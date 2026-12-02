/**
 * 用例替身：把「宿主桥」形状的假调用（`plugin.list` + `plugin.call`）接成本插件界面拿到的平台客户端。
 * 这几份用例随界面从桌面应用迁进本插件（design §23.15），断言仍落在 owner 发现与 control 入参上。
 */
import type { SurfaceControlClient } from '@/surface/data/port.js';

export interface HostBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface Topic {
  readonly onMessage: (message: { readonly seq: number; readonly payload: unknown }) => void;
  readonly onResync: () => void;
}

export function bridgeClient(bridge: HostBridge): SurfaceControlClient & {
  emit(topic: string, payload: unknown): void;
} {
  let owners: Promise<readonly { id: string; controls: readonly string[] }[]> | undefined;
  const topics = new Map<string, Set<Topic>>();
  let seq = 0;
  return {
    async callControl(method, params = {}) {
      owners ??= bridge
        .call('plugin.list')
        .then((rows) =>
          Array.isArray(rows) ? (rows as { id: string; controls: readonly string[] }[]) : [],
        );
      const owner = (await owners).find((row) => row.controls?.includes(method));
      if (owner === undefined) {
        throw new Error('当前没有可用的插件提供这一操作。');
      }
      return bridge.call('plugin.call', { pluginId: owner.id, method, params });
    },
    subscribe(topic, onMessage, onResync) {
      const listener = { onMessage, onResync };
      const set = topics.get(topic) ?? new Set();
      set.add(listener);
      topics.set(topic, set);
      return () => set.delete(listener);
    },
    emit(topic, payload) {
      seq += 1;
      for (const listener of topics.get(topic) ?? []) {
        listener.onMessage({ seq, payload });
      }
    },
  };
}
