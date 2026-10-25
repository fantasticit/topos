import {
  parsePluginTopicServerFrame,
  type PluginTopicDeliveryFrame,
  type PluginTopicOpenedFrame,
  type PluginTopicServerFrame,
} from './contracts/plugin-topic-wire.js';

export interface PluginTopicEvent {
  readonly cursor: string;
  readonly payload: unknown;
}

export interface OpenPluginTopicRequest {
  readonly pluginId: string;
  readonly topic: string;
  readonly cursor?: string | undefined;
  readonly listener: (event: PluginTopicEvent) => void | Promise<void>;
  readonly signal?: AbortSignal | undefined;
}

export interface PluginTopicClosure {
  readonly code: string;
  readonly message: string;
}

export interface PluginTopicSubscription {
  readonly subscriptionId: string;
  readonly plugin: {
    readonly id: string;
    readonly version: string;
    readonly generation: number;
    readonly topic: string;
  };
  close(): void;
  readonly closed: Promise<PluginTopicClosure>;
}

interface PendingSubscription {
  readonly request: OpenPluginTopicRequest;
  readonly resolve: (subscription: PluginTopicSubscription) => void;
  readonly reject: (error: Error) => void;
  readonly removeAbort: () => void;
}

interface ActiveSubscription {
  readonly request: OpenPluginTopicRequest;
  readonly subscription: PluginTopicSubscription;
  readonly settle: (closure: PluginTopicClosure) => void;
  tail: Promise<void>;
  lastDeliveryId: number;
}

export interface PluginTopicClient {
  open(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription>;
  handle(raw: unknown): boolean;
  disconnect(): void;
}

const CONNECTION_MESSAGE = '与后台服务的连接已断开，本次订阅已结束。应用会自动重连，请稍后重试。';

function isKnownFrameType(raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return false;
  }
  const type = Reflect.get(raw, 'type');
  return (
    type === 'plugin-subscription-opened' ||
    type === 'plugin-topic' ||
    type === 'plugin-subscription-closed'
  );
}

function deferredClosure(): {
  readonly promise: Promise<PluginTopicClosure>;
  readonly settle: (closure: PluginTopicClosure) => void;
} {
  let settle = (_closure: PluginTopicClosure): void => undefined;
  const promise = new Promise<PluginTopicClosure>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

class BrowserPluginTopicClient implements PluginTopicClient {
  private nextRequest = 1;
  private disconnected?: Error;
  private readonly pending = new Map<string, PendingSubscription>();
  private readonly active = new Map<string, ActiveSubscription>();

  constructor(private readonly send: (body: object) => void) {}

  private failConnection(error = new Error(CONNECTION_MESSAGE)): void {
    if (this.disconnected !== undefined) {
      return;
    }
    this.disconnected = error;
    for (const entry of this.pending.values()) {
      entry.removeAbort();
      entry.reject(error);
    }
    this.pending.clear();
    for (const subscriptionId of [...this.active.keys()]) {
      this.closeActive(subscriptionId, {
        code: 'CONNECTION_CLOSED',
        message: CONNECTION_MESSAGE,
      });
    }
  }

  private sendFrame(body: object): boolean {
    try {
      this.send(body);
      return true;
    } catch (error) {
      this.failConnection(error instanceof Error ? error : new Error(CONNECTION_MESSAGE));
      return false;
    }
  }

  private closeActive(subscriptionId: string, closure: PluginTopicClosure): void {
    const entry = this.active.get(subscriptionId);
    if (entry === undefined) {
      return;
    }
    this.active.delete(subscriptionId);
    entry.settle(closure);
  }

  private opened(frame: PluginTopicOpenedFrame): void {
    const entry = this.pending.get(frame.requestId);
    if (entry === undefined) {
      return;
    }
    entry.removeAbort();
    const wrongOwner = frame.plugin.id !== entry.request.pluginId;
    const duplicateSubscription = this.active.has(frame.subscriptionId);
    if (wrongOwner || duplicateSubscription) {
      this.pending.delete(frame.requestId);
      this.sendFrame(
        duplicateSubscription
          ? { type: 'plugin-unsubscribe', requestId: frame.requestId }
          : { type: 'plugin-unsubscribe', subscriptionId: frame.subscriptionId },
      );
      entry.reject(new Error('后台服务返回了与请求不一致的插件订阅。请稍后重试。'));
      return;
    }
    this.pending.delete(frame.requestId);
    const closure = deferredClosure();
    const subscription: PluginTopicSubscription = {
      subscriptionId: frame.subscriptionId,
      plugin: { ...frame.plugin, topic: entry.request.topic },
      close: () => {
        if (this.active.get(frame.subscriptionId)?.subscription !== subscription) {
          return;
        }
        this.sendFrame({ type: 'plugin-unsubscribe', subscriptionId: frame.subscriptionId });
        this.closeActive(frame.subscriptionId, {
          code: 'CLIENT_CLOSED',
          message: '订阅已由客户端关闭。',
        });
      },
      closed: closure.promise,
    };
    this.active.set(frame.subscriptionId, {
      request: entry.request,
      subscription,
      settle: closure.settle,
      tail: Promise.resolve(),
      lastDeliveryId: 0,
    });
    entry.resolve(subscription);
  }

  private deliver(frame: PluginTopicDeliveryFrame): void {
    const entry = this.active.get(frame.subscriptionId);
    const samePlugin = entry?.subscription.plugin.id === frame.pluginId;
    const sameTopic = entry?.subscription.plugin.topic === frame.topic;
    const sameGeneration = entry?.subscription.plugin.generation === frame.generation;
    if (entry === undefined) {
      return;
    }
    if (!samePlugin || !sameTopic || !sameGeneration) {
      this.sendFrame({ type: 'plugin-unsubscribe', subscriptionId: frame.subscriptionId });
      this.closeActive(frame.subscriptionId, {
        code: 'PROTOCOL_ERROR',
        message: '后台服务返回了与订阅不一致的插件更新。',
      });
      return;
    }
    if (frame.deliveryId !== entry.lastDeliveryId + 1) {
      this.sendFrame({ type: 'plugin-unsubscribe', subscriptionId: frame.subscriptionId });
      this.closeActive(frame.subscriptionId, {
        code: 'PROTOCOL_ERROR',
        message: '后台服务返回了不连续的插件更新。',
      });
      return;
    }
    entry.lastDeliveryId = frame.deliveryId;
    entry.tail = entry.tail.then(async () => {
      if (this.active.get(frame.subscriptionId) !== entry) {
        return;
      }
      try {
        await entry.request.listener({ cursor: frame.cursor, payload: frame.payload });
      } catch {
        if (this.active.get(frame.subscriptionId) !== entry) {
          return;
        }
        this.sendFrame({ type: 'plugin-unsubscribe', subscriptionId: frame.subscriptionId });
        this.closeActive(frame.subscriptionId, {
          code: 'LISTENER_FAILED',
          message: '订阅监听器未能处理本次更新，订阅已结束。',
        });
        return;
      }
      if (this.active.get(frame.subscriptionId) === entry) {
        this.sendFrame({
          type: 'plugin-topic-ack',
          subscriptionId: frame.subscriptionId,
          through: frame.deliveryId,
        });
      }
    });
  }

  private handleFrame(frame: PluginTopicServerFrame): void {
    if (frame.type === 'plugin-subscription-opened') {
      this.opened(frame);
    } else if (frame.type === 'plugin-topic') {
      this.deliver(frame);
    } else {
      if (frame.requestId !== undefined) {
        const entry = this.pending.get(frame.requestId);
        this.pending.delete(frame.requestId);
        entry?.removeAbort();
        entry?.reject(new Error(frame.message));
      }
      if (frame.subscriptionId !== undefined) {
        this.closeActive(frame.subscriptionId, { code: frame.code, message: frame.message });
      }
    }
  }

  open(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription> {
    if (this.disconnected !== undefined) {
      return Promise.reject(this.disconnected);
    }
    if (request.signal?.aborted) {
      return Promise.reject(new Error('订阅已取消。'));
    }
    const requestId = `plugin-topic-${String(this.nextRequest)}`;
    this.nextRequest += 1;
    const abort = (): void => {
      const entry = this.pending.get(requestId);
      if (entry === undefined) {
        return;
      }
      this.pending.delete(requestId);
      entry.removeAbort();
      this.sendFrame({ type: 'plugin-unsubscribe', requestId });
      entry.reject(new Error('订阅已取消。'));
    };
    const openedPromise = new Promise<PluginTopicSubscription>((resolve, reject) => {
      this.pending.set(requestId, {
        request,
        resolve,
        reject,
        removeAbort: () => request.signal?.removeEventListener('abort', abort),
      });
    });
    this.sendFrame({
      type: 'plugin-subscribe',
      requestId,
      pluginId: request.pluginId,
      topic: request.topic,
      ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
    });
    if (this.pending.has(requestId) && request.signal !== undefined) {
      request.signal.addEventListener('abort', abort, { once: true });
      if (request.signal.aborted) {
        abort();
      }
    }
    return openedPromise;
  }

  handle(raw: unknown): boolean {
    const frame = parsePluginTopicServerFrame(raw);
    if (frame === undefined) {
      if (isKnownFrameType(raw)) {
        this.failConnection(new Error('后台服务返回了无效的插件更新协议帧，本次订阅连接已关闭。'));
        return true;
      }
      return false;
    }
    this.handleFrame(frame);
    return true;
  }

  disconnect(): void {
    this.failConnection();
  }
}

export function createPluginTopicClient(send: (body: object) => void): PluginTopicClient {
  return new BrowserPluginTopicClient(send);
}
