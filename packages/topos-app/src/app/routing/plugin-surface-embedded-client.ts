import type { SurfaceInstancesPush, SurfaceReport, SurfaceTopicPush } from '@topos/plugin-contract';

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
  close(): void;
}

interface TopicListener {
  readonly onMessage: (message: { readonly seq: number; readonly payload: unknown }) => void;
  readonly onResync: () => void;
}

export interface EmbeddedSurfaceClientHandle {
  readonly client: EmbeddedSurfaceClient;
  receiveTopic(push: SurfaceTopicPush): void;
  pushInstances(instances: SurfaceInstancesPush['instances']): void;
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
  const nextId = (): string => `embedded-${String(++sequence)}`;
  const client: EmbeddedSurfaceClient = {
    call(method, params = {}) {
      return closed || method.trim() === ''
        ? Promise.reject(new Error('插件界面连接不可用。'))
        : input.perform(method, params);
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
      listeners.clear();
      locationSubscriptions.forEach((stop) => stop());
      locationSubscriptions.clear();
      instanceListeners.clear();
      input.topics.dispose();
    },
  };
  return {
    client: Object.freeze(client),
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
