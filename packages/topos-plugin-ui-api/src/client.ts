import { validSurfaceColors } from './surface-colors.js';
import { createLocationFeed } from './client-location.js';
import type {
  SurfaceAppearancePush,
  SurfaceAppearanceReady,
  SurfaceInstancesPush,
  SurfaceReport,
  SurfaceTopicPush,
} from '@topos/plugin-contract';

import {
  PLUGIN_SURFACE_PROTOCOL,
  type PluginSurfaceHandshake,
  type PluginSurfaceRequest,
  type PluginSurfaceResponse,
} from './index.js';
import { randomSurfaceId } from './random-id.js';
import { adoptDocumentStyleNonce } from './style-nonce.js';
import { createAppearanceSync } from './appearance-sync.js';

interface ParentEndpoint {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface PluginSurfaceEnvironment {
  readonly href: string;
  readonly parent: ParentEndpoint;
  addMessageListener(listener: (event: MessageEvent) => void): void;
  removeMessageListener(listener: (event: MessageEvent) => void): void;
  /**
   * 界面文档上的按键监听。给了它，客户端就把界面里没人处理的 Esc 转成 `surface.dismiss`
   * 交给 App——焦点在 iframe 里时按键到不了 App 的文档，浮层只能靠这一条收起。
   */
  addKeyListener?(listener: (event: KeyboardEvent) => void): void;
  removeKeyListener?(listener: (event: KeyboardEvent) => void): void;
  addMouseListener?(listener: (event: MouseEvent) => void): void;
  removeMouseListener?(listener: (event: MouseEvent) => void): void;
  /**
   * 接手宿主为本次文档响应签发的样式 nonce（见 `style-nonce.ts`）。连接时最先调用，
   * 早于界面渲染任何组件，于是组件库注入的样式都带着它。
   */
  adoptStyleNonce?(): void;
  applyAppearance?(appearance: SurfaceAppearancePush): void | Promise<void>;
  stopAppearance?(): void;
  randomId(): string;
}

export interface PluginSurfaceConnectionOptions {
  /** React 主题 Provider 提交本次外观后才向宿主确认。 */
  readonly waitForThemeCommit?: true;
}

export interface PluginSurfaceTopicMessage {
  readonly seq: number;
  readonly payload: unknown;
}

export interface PluginSurfaceClient {
  /** 对端支持实例位置报告时为 true；旧 App 的握手不带该能力。 */
  readonly supportsRevealOffsets?: boolean;
  call(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /**
   * 订阅本插件清单声明过的主题；未声明或插件不可用时 App 拒绝并经 `onError` 告知。
   * `onResync` 表示中间可能丢了事件，界面应重新取一次完整状态。
   */
  subscribe(
    topic: string,
    onMessage: (message: PluginSurfaceTopicMessage) => void,
    onResync: () => void,
    onError?: (error: Error) => void,
  ): () => void;
  /** 向 App 上报主体高度、计数与有无内容；标题行由 App 在 iframe 外绘制。 */
  report(summary: SurfaceReport): Promise<void>;
  /**
   * `transcript-card` 槽界面收这一组实时卡实例（design §23.22）。App 每次推整组快照；监听登记之前
   * 已到的那一组立刻交给它。返回退订函数。
   */
  onInstances(listener: (instances: SurfaceInstancesPush['instances']) => void): () => void;
  onLocation?(listener: (value: string | null) => void): () => void;
  /** 嵌入承载器提供实际展示状态；订阅立即收到当前值，关闭时为 false。 */
  onVisibility?(listener: (visible: boolean) => void): () => void;
  close(): void;
}

interface TopicListener {
  readonly onMessage: (message: PluginSurfaceTopicMessage) => void;
  readonly onResync: () => void;
}

interface ConnectionIdentity {
  readonly nonce: string;
  readonly generation: number;
}

function identityOf(href: string): ConnectionIdentity {
  const query = new URL(href).searchParams;
  const nonce = query.get('nonce') ?? '';
  const generation = Number(query.get('generation'));
  if (nonce === '' || !Number.isSafeInteger(generation) || generation < 1) {
    throw new Error('插件界面缺少有效的连接身份。');
  }
  return { nonce, generation };
}

/**
 * 让按键监听排在界面自己所有监听**之后**才看到事件。
 *
 * 界面里的层（例如它自己的对话框）在 `window` 上认领 Esc 时多半只调 `stopPropagation`
 * ——同一目标上的其余监听照样会跑，只是能读到 `cancelBubble`。所以必须排在最后读：
 * 每次按键在捕获阶段先把监听摘下、再挂回冒泡阶段的队尾（同一目标的监听表按调用时刻
 * 取快照，冒泡阶段那份快照就含着它）。事件若在更早的节点就被拦下，它不会被调到——
 * 那正是「已被认领」。
 */
function lateKeyListeners(): Pick<
  PluginSurfaceEnvironment,
  'addKeyListener' | 'removeKeyListener'
> {
  const captures = new Map<(event: KeyboardEvent) => void, () => void>();
  return {
    addKeyListener(listener) {
      const capture = () => {
        window.removeEventListener('keydown', listener);
        window.addEventListener('keydown', listener, { once: true });
      };
      captures.set(listener, capture);
      window.addEventListener('keydown', capture, true);
    },
    removeKeyListener(listener) {
      const capture = captures.get(listener);
      if (capture !== undefined) {
        window.removeEventListener('keydown', capture, true);
        captures.delete(listener);
      }
      window.removeEventListener('keydown', listener);
    },
  };
}

function browserEnvironment(options?: PluginSurfaceConnectionOptions): PluginSurfaceEnvironment {
  const appearance = createAppearanceSync(
    document.documentElement,
    options?.waitForThemeCommit === true,
  );
  return {
    href: window.location.href,
    parent: window.parent,
    addMessageListener: (listener) => window.addEventListener('message', listener),
    removeMessageListener: (listener) => window.removeEventListener('message', listener),
    ...lateKeyListeners(),
    addMouseListener: (listener) => window.addEventListener('mouseup', listener),
    removeMouseListener: (listener) => window.removeEventListener('mouseup', listener),
    adoptStyleNonce: () => {
      adoptDocumentStyleNonce(document);
    },
    applyAppearance: appearance.apply,
    stopAppearance: appearance.stop,
    randomId: randomSurfaceId,
  };
}

function responseOf(value: unknown): PluginSurfaceResponse | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return row.kind === 'topos.surface.response' && typeof row.requestId === 'string'
    ? (value as PluginSurfaceResponse)
    : null;
}

function topicPushOf(value: unknown): SurfaceTopicPush | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const event = row.event as Record<string, unknown> | null | undefined;
  const validEvent =
    typeof event === 'object' &&
    event !== null &&
    (event.type === 'resync' || (event.type === 'message' && typeof event.seq === 'number'));
  return row.kind === 'topos.surface.topic' && typeof row.subscriptionId === 'string' && validEvent
    ? (value as SurfaceTopicPush)
    : null;
}

function instancesPushOf(value: unknown): SurfaceInstancesPush | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  if (row.kind !== 'topos.surface.instances' || !Array.isArray(row.instances)) {
    return null;
  }
  const valid = row.instances.every(
    (one) =>
      typeof one === 'object' &&
      one !== null &&
      typeof (one as Record<string, unknown>).key === 'string' &&
      (one as Record<string, unknown>).key !== '' &&
      'payload' in one,
  );
  return valid ? (value as SurfaceInstancesPush) : null;
}

function appearancePushOf(value: unknown): SurfaceAppearancePush | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return row.kind === 'topos.surface.appearance' &&
    (row.scheme === 'light' || row.scheme === 'dark') &&
    (row.backgroundImage === 'on' || row.backgroundImage === 'off') &&
    (row.controlStyle === undefined ||
      row.controlStyle === 'default' ||
      row.controlStyle === 'illustrated') &&
    (row.motion === undefined || row.motion === 'system' || row.motion === 'reduce') &&
    validSurfaceColors(row.surfaces)
    ? (value as SurfaceAppearancePush)
    : null;
}

function applyAppearancePush(
  port: MessagePort,
  apply: ((appearance: SurfaceAppearancePush) => void | Promise<void>) | undefined,
  appearance: SurfaceAppearancePush,
  current: () => boolean,
): void {
  if (apply === undefined) {
    return;
  }
  const applied = apply(appearance);
  const acknowledge = () => {
    if (!current()) {
      return;
    }
    const ready: SurfaceAppearanceReady = {
      kind: 'topos.surface.appearance-ready',
      scheme: appearance.scheme,
      backgroundImage: appearance.backgroundImage,
      ...(appearance.revision === undefined ? {} : { revision: appearance.revision }),
    };
    port.postMessage(ready);
  };
  if (applied !== undefined && applied !== null && typeof applied.then === 'function') {
    // 提交失败时不回确认；宿主的加载失败路径会在超时后给出重试入口。
    void applied.then(acknowledge, () => undefined);
  } else {
    acknowledge();
  }
}

function appearanceReceiver(
  port: MessagePort,
  apply: ((appearance: SurfaceAppearancePush) => void | Promise<void>) | undefined,
  isClosed: () => boolean,
): (value: unknown) => boolean {
  let sequence = 0;
  return (value) => {
    const appearance = appearancePushOf(value);
    if (appearance === null) {
      return false;
    }
    sequence += 1;
    const currentSequence = sequence;
    applyAppearancePush(port, apply, appearance, () => !isClosed() && sequence === currentSequence);
    return true;
  };
}

type InstancesListener = (instances: SurfaceInstancesPush['instances']) => void;

/** 实时卡实例的收件处：留住最新一组，后到的监听立刻拿到它。 */
function createInstanceFeed() {
  const listeners = new Set<InstancesListener>();
  let latest: SurfaceInstancesPush['instances'] | undefined;
  return {
    /** 是实例推送即收下并投递，回 `true`；否则 `false`。 */
    receive(value: unknown): boolean {
      const push = instancesPushOf(value);
      if (push === null) {
        return false;
      }
      latest = push.instances;
      for (const listener of listeners) {
        listener(push.instances);
      }
      return true;
    },
    add(listener: InstancesListener): () => void {
      listeners.add(listener);
      if (latest !== undefined) {
        listener(latest);
      }
      return () => {
        listeners.delete(listener);
      };
    },
    clear(): void {
      listeners.clear();
    },
  };
}

function deliverTopic(listeners: ReadonlyMap<string, TopicListener>, push: SurfaceTopicPush): void {
  const listener = listeners.get(push.subscriptionId);
  if (listener === undefined) {
    return;
  }
  if (push.event.type === 'resync') {
    listener.onResync();
    return;
  }
  listener.onMessage({ seq: push.event.seq, payload: push.event.payload });
}

/**
 * 界面里没人接手的 Esc 统一转给 App（`surface.dismiss`），App 收起承载界面的那一层。
 * 界面自己的层先处理：用 `preventDefault` 或 `stopPropagation` 认领的不转（antd 的
 * 对话框关自己时即 `stopPropagation`），于是 Esc 一次只收最内层；输入法组字中的不转。
 * App 那一侧不收时安静失败。
 */
function forwardEscape(
  environment: PluginSurfaceEnvironment,
  client: PluginSurfaceClient,
): () => void {
  const listener = (event: KeyboardEvent) => {
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      !event.defaultPrevented &&
      !event.isComposing &&
      !event.cancelBubble &&
      (event.code === 'BracketLeft' || event.code === 'BracketRight')
    ) {
      event.preventDefault();
      void client
        .call('navigation.history', {
          direction: event.code === 'BracketLeft' ? 'back' : 'forward',
        })
        .catch(() => undefined);
      return;
    }
    if (
      event.key !== 'Escape' ||
      event.isComposing ||
      event.defaultPrevented ||
      event.cancelBubble
    ) {
      return;
    }
    client.call('surface.dismiss').catch(() => undefined);
  };
  environment.addKeyListener?.(listener);
  const mouse = (event: MouseEvent) => {
    if (event.button !== 3 && event.button !== 4) {
      return;
    }
    event.preventDefault();
    void client
      .call('navigation.history', { direction: event.button === 3 ? 'back' : 'forward' })
      .catch(() => undefined);
  };
  environment.addMouseListener?.(mouse);
  return () => {
    environment.removeKeyListener?.(listener);
    environment.removeMouseListener?.(mouse);
  };
}

function completeResponse(
  pending: Map<
    string,
    { readonly resolve: (value: unknown) => void; readonly reject: (reason: Error) => void }
  >,
  value: unknown,
): void {
  const response = responseOf(value);
  const request = response === null ? undefined : pending.get(response.requestId);
  if (response === null || request === undefined) {
    return;
  }
  pending.delete(response.requestId);
  if (response.outcome.ok) {
    request.resolve(response.outcome.value);
  } else {
    request.reject(
      Object.assign(new Error(response.outcome.message), { code: response.outcome.code }),
    );
  }
}

function clientOf(
  port: MessagePort,
  randomId: () => string,
  applyAppearance: ((appearance: SurfaceAppearancePush) => void | Promise<void>) | undefined,
  onClose: () => void,
  supportsRevealOffsets: boolean,
): PluginSurfaceClient {
  const pending = new Map<
    string,
    { readonly resolve: (value: unknown) => void; readonly reject: (reason: Error) => void }
  >();
  const topics = new Map<string, TopicListener>();
  const instances = createInstanceFeed();
  const locations = createLocationFeed();
  let closed = false;
  const receiveAppearance = appearanceReceiver(port, applyAppearance, () => closed);
  port.onmessage = (event) => {
    if (locations.receive(event.data)) {
      return;
    }
    if (receiveAppearance(event.data)) {
      return;
    }
    if (instances.receive(event.data)) {
      return;
    }
    const push = topicPushOf(event.data);
    if (push !== null) {
      deliverTopic(topics, push);
      return;
    }
    completeResponse(pending, event.data);
  };
  port.start();
  const client: PluginSurfaceClient = {
    supportsRevealOffsets,
    call(method: string, params: Readonly<Record<string, unknown>> = {}) {
      if (closed || method.trim() === '') {
        return Promise.reject(new Error('插件界面连接不可用。'));
      }
      const requestId = randomId();
      return new Promise<unknown>((resolve, reject) => {
        pending.set(requestId, { resolve, reject });
        const request: PluginSurfaceRequest = {
          kind: 'topos.surface.request',
          requestId,
          capability: method,
          input: params,
        };
        port.postMessage(request);
      });
    },
    callControl(method: string, params: Readonly<Record<string, unknown>> = {}) {
      return this.call('control.call', { method, params });
    },
    subscribe(topic, onMessage, onResync, onError) {
      const subscriptionId = randomId();
      topics.set(subscriptionId, { onMessage, onResync });
      this.call('topic.subscribe', { subscriptionId, topic }).catch((error: unknown) => {
        topics.delete(subscriptionId);
        onError?.(error instanceof Error ? error : new Error('主题订阅未能建立。'));
      });
      return () => {
        if (!topics.delete(subscriptionId) || closed) {
          return;
        }
        this.call('topic.unsubscribe', { subscriptionId }).catch(() => undefined);
      };
    },
    async report(summary) {
      await this.call('surface.report', { ...summary });
    },
    onLocation: locations.subscribe,
    onInstances(listener) {
      return instances.add(listener);
    },
    close() {
      if (closed) {
        return;
      }
      closed = true;
      onClose();
      locations.clear();
      topics.clear();
      instances.clear();
      port.onmessage = null;
      port.close();
      for (const request of pending.values()) {
        request.reject(new Error('插件界面连接已关闭。'));
      }
      pending.clear();
    },
  };
  return Object.freeze(client);
}

export function connectPluginSurface(
  surfaceId: string,
  environmentOrOptions: PluginSurfaceEnvironment | PluginSurfaceConnectionOptions = {},
): Promise<PluginSurfaceClient> {
  if (surfaceId.trim() === '') {
    throw new Error('插件界面标识不能为空。');
  }
  const environment =
    'href' in environmentOrOptions
      ? environmentOrOptions
      : browserEnvironment(environmentOrOptions);
  const identity = identityOf(environment.href);
  environment.adoptStyleNonce?.();
  return new Promise((resolve) => {
    const connected = (event: MessageEvent) => {
      const row = event.data as Record<string, unknown> | null;
      if (
        event.source !== environment.parent ||
        row?.kind !== 'topos.surface.connected' ||
        row.surfaceId !== surfaceId ||
        row.generation !== identity.generation ||
        event.ports[0] === undefined
      ) {
        return;
      }
      environment.removeMessageListener(connected);
      const protocol = row.protocol as { major?: unknown; minor?: unknown } | undefined;
      const supportsRevealOffsets =
        protocol?.major === 1 && typeof protocol.minor === 'number' && protocol.minor >= 5;
      let stopForwarding = (): void => undefined;
      const client = clientOf(
        event.ports[0],
        environment.randomId,
        environment.applyAppearance,
        () => {
          stopForwarding();
          environment.stopAppearance?.();
        },
        supportsRevealOffsets,
      );
      stopForwarding = forwardEscape(environment, client);
      resolve(client);
    };
    environment.addMessageListener(connected);
    const handshake: PluginSurfaceHandshake = {
      kind: 'topos.surface.connect',
      protocol: PLUGIN_SURFACE_PROTOCOL,
      nonce: identity.nonce,
      surfaceId,
      generation: identity.generation,
    };
    environment.parent.postMessage(handshake, '*');
  });
}
