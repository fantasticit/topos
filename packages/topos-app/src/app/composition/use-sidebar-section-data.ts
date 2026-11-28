import { useEffect, useMemo, useState } from 'react';
import { parseSidebarSection, type PluginSidebarSectionData } from '@topos/plugin-contract';
import type { HostBridge } from '@/platform/host/host-bridge.js';

// 连接承载用户身份；连接销毁后缓存可回收，不跨用户或工作区复用。
const caches = new WeakMap<HostBridge, Map<string, PluginSidebarSectionData>>();
export function useSidebarSectionData(
  bridge: HostBridge | undefined,
  workspaceId: string,
  pluginId: string,
  surfaceId: string,
  method: string,
  retry: number,
) {
  const key = JSON.stringify([workspaceId, pluginId, surfaceId, method]);
  const cache = useMemo(() => {
    if (!bridge) {
      return undefined;
    }
    const existing = caches.get(bridge) ?? new Map<string, PluginSidebarSectionData>();
    caches.set(bridge, existing);
    return existing;
  }, [bridge]);
  const [snapshot, setSnapshot] = useState(() => ({ cache, key, data: cache?.get(key) ?? null }));
  const data =
    snapshot.cache === cache && snapshot.key === key ? snapshot.data : (cache?.get(key) ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        if (!bridge || !workspaceId) {
          return;
        }
        const value = await bridge.call('plugin.call', {
          pluginId,
          method,
          params: { workspaceId },
        });
        const parsed = parseSidebarSection(value);
        if (!parsed) {
          throw new Error('侧栏数据不可用');
        }
        if (active) {
          cache?.set(key, parsed);
          setSnapshot({ cache, key, data: parsed });
          setFailed(false);
        }
      } catch {
        if (active) {
          setFailed(true);
        }
      } finally {
        if (active) {
          timer = setTimeout(() => void read(), 3000);
        }
      }
    };
    if (!bridge || !workspaceId) {
      setFailed(Boolean(workspaceId));
      return;
    }
    setFailed(false);
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [bridge, workspaceId, pluginId, surfaceId, method, retry, key, cache]);
  return { data, failed };
}
