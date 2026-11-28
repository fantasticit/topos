import { PLUGIN_CONNECTION_RPC_METHODS } from '@topos/plugin-contract';
import { useCallback, useEffect, useState } from 'react';
import { connectionStatusOf, type PluginConnectionStatus } from '@topos/plugin-contract';
import type { PluginManagementBridge } from '../model/plugin-management.js';
const events = new WeakMap<object, EventTarget>();
function bus(bridge: object) {
  let target = events.get(bridge);
  if (!target) {
    target = new EventTarget();
    events.set(bridge, target);
  }
  return target;
}
export function announceConnection(bridge: PluginManagementBridge, pluginId: string) {
  bus(bridge).dispatchEvent(new Event(pluginId));
}
export function usePluginConnection(
  bridge: PluginManagementBridge | undefined,
  pluginId: string,
  enabled: boolean,
) {
  const [value, setValue] = useState<PluginConnectionStatus>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    setValue(undefined);
    if (!enabled) {
      return;
    }
    if (!bridge) {
      setValue({ state: 'unavailable', reason: '后台服务未连接，请恢复连接后重试。' });
      return;
    }
    let active = true;
    void bridge
      .call(PLUGIN_CONNECTION_RPC_METHODS.status, { pluginId })
      .then((result) => {
        if (active) {
          setValue(
            result === null
              ? { state: 'unavailable', reason: '连接状态尚不可用，请刷新状态。' }
              : connectionStatusOf(result),
          );
        }
      })
      .catch(() => {
        if (active) {
          setValue({ state: 'unavailable', reason: '连接状态无法读取，请重试。' });
        }
      });
    return () => {
      active = false;
    };
  }, [bridge, pluginId, enabled, revision]);
  useEffect(() => {
    if (!bridge || !enabled) {
      return;
    }
    const target = bus(bridge);
    target.addEventListener(pluginId, refresh);
    return () => target.removeEventListener(pluginId, refresh);
  }, [bridge, pluginId, enabled, refresh]);
  return { value, setValue, refresh };
}
