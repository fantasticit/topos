import type { SurfaceInstancesPush, SurfaceReport, SurfaceTopicPush } from '@topos/plugin-contract';

import { surfaceErrorCode } from './plugin-surface-port.js';
import type { SurfaceTopicBridge } from './plugin-surface-topics.js';

export interface EmbeddedSurfaceClient {
  call(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  subscribe(
    topic: string,
    onMessage: (message: { readonly seq: number; readonly payload: unknown }) => void,
    onResync: () => void,
    onError?: (error: Error) => void,
  ): () => void;
  report(summary: SurfaceReport): Promise<void>;
  onInstances(listener: (instances: SurfaceInstancesPush['instances']) => void): () => void;
  onLocation?(listener: (value: string | null) => void): () => void;
  onVisibility?(listener: (visible: boolean) => void): () => void;
  close(): void;
}

interface TopicListener {
  readonly onMessage: (message: { readonly seq: number; readonly payload: unknown }) => void;
  readonly onResync: () => void;
}

export interface EmbeddedSurfaceClientHandle {
  readonly client: EmbeddedSurfaceClient;
  receiveTopic(push: SurfaceTopicPush): void;
  pushVisibility(visible: boolean): void;
  pushInstances(instances: SurfaceInstancesPush['instances']): void;
}

/**
 * 宿主 JSON-RPC 失败带着数字 `code`：换成与独占端口同一份稳定码（`data.code` 优先），
 * 插件界面在两条路径上拿到同形的错误。其余错误本来就是平台自己的，原样交出。
 */
function normalizedFailure(error: unknown): unknown {
  if (typeof (error as { code?: unknown } | null)?.code !== 'number') {
    return error;
  }
  const message = error instanceof Error ? error.message : '该操作未能完成。';
  return Object.assign(new Error(message), { code: surfaceErrorCode(error) });
}

/** 展示状态独立于装载状态；驻留模块可据此释放交互资源。 */
function visibilityFeed() {
  let visible = true;
  let closed = false;
  const listeners = new Set<(visible: boolean) => void>();
  return {
    subscribe(listener: (visible: boolean) => void) {
      if (closed) {
        listener(false);
        return () => undefined;
      }
      listeners.add(listener);
      listener(visible);
      return () => {
        listeners.delete(listener);
      };
    },
    push(value: boolean) {
      if (closed || visible === value) {
        return;
      }
      visible = value;
      listeners.forEach((listener) => listener(value));
    },
    close() {
      closed = true;
      listeners.forEach((listener) => listener(false));
      listeners.clear();
    },
  };
}

/** embedded 模块与 iframe 共用上层 request dispatcher；这里只把函数调用适配成同一份 client。 */
export function createEmbeddedSurfaceClient(input: {
  readonly location?: import('./plugin-surface-host-types.js').SurfacePlatform['location'];
  readonly topics: SurfaceTopicBridge;
  readonly perform: (
    capability: string,
    params: Readonly<Record<string, unknown>>,
  ) => Promise<unknown>;
}): EmbeddedSurfaceClientHandle {
  const listeners = new Map<string, TopicListener>();
  const locationSubscriptions = new Set<() => void>();
  const instanceListeners = new Set<(instances: SurfaceInstancesPush['instances']) => void>();
  let latestInstances: SurfaceInstancesPush['instances'] | undefined;
  let sequence = 0;
  let closed = false;
  const visibility = visibilityFeed();
  const nextId = (): string => `embedded-${String(++sequence)}`;
  const client: EmbeddedSurfaceClient = {
    call(method, params = {}) {
      return closed || method.trim() === ''
        ? Promise.reject(new Error('插件界面连接不可用。'))
        : input.perform(method, params).catch((error: unknown) => {
            throw normalizedFailure(error);
          });
    },
    callControl(method, params = {}) {
      return this.call('control.call', { method, params });
    },
    subscribe(topic, onMessage, onResync, onError) {
      const subscriptionId = nextId();
      listeners.set(subscriptionId, { onMessage, onResync });
      input.topics.subscribe(subscriptionId, topic).catch((error: unknown) => {
        listeners.delete(subscriptionId);
        onError?.(error instanceof Error ? error : new Error('主题订阅未能建立。'));
      });
      return () => {
        if (listeners.delete(subscriptionId) && !closed) {
          input.topics.unsubscribe(subscriptionId);
        }
      };
    },
    report(summary) {
      return this.call('surface.report', { ...summary }).then(() => undefined);
    },
    onLocation(listener) {
      if (closed || input.location === undefined) {
        return () => undefined;
      }
      const stop = input.location.subscribe(() => listener(input.location?.read() ?? null));
      locationSubscriptions.add(stop);
      return () => {
        stop();
        locationSubscriptions.delete(stop);
      };
    },
    onVisibility: visibility.subscribe,
    onInstances(listener) {
      instanceListeners.add(listener);
      if (latestInstances !== undefined) {
        listener(latestInstances);
      }
      return () => instanceListeners.delete(listener);
    },
    close() {
      if (closed) {
        return;
      }
      closed = true;
      visibility.close();
      listeners.clear();
      locationSubscriptions.forEach((stop) => stop());
      locationSubscriptions.clear();
      instanceListeners.clear();
      input.topics.dispose();
    },
  };
  return {
    client: Object.freeze(client),
    pushVisibility: visibility.push,
    receiveTopic(push) {
      const listener = listeners.get(push.subscriptionId);
      if (listener === undefined) {
        return;
      }
      if (push.event.type === 'resync') {
        listener.onResync();
      } else {
        listener.onMessage({ seq: push.event.seq, payload: push.event.payload });
      }
    },
    pushInstances(instances) {
      latestInstances = instances;
      for (const listener of instanceListeners) {
        listener(instances);
      }
    },
  };
}
