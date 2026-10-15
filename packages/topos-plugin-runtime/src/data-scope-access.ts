import type {
  PluginDataScopeHandle,
  PluginDataScopeIdentity,
  PluginDataScopeKind,
  PluginIdentity,
  PluginPlatformAccess,
} from '@topos/plugin-node-api';

import { createScopeEpoch } from './scope.js';

export function createScopedDataHandle(
  plugin: PluginIdentity,
  kind: PluginDataScopeKind,
  id: string,
  parent: PluginDataScopeHandle | undefined,
) {
  const epoch = createScopeEpoch(kind, id);
  const local = epoch.handle();
  const handle: PluginDataScopeHandle = Object.freeze({
    assertActive(): PluginDataScopeIdentity {
      parent?.assertActive();
      const identity = local.assertActive();
      return Object.freeze({ plugin, id: identity.id, epoch: identity.epoch, kind });
    },
    onInvalidate(listener: () => void) {
      let called = false;
      const once = () => {
        if (!called) {
          called = true;
          listener();
        }
      };
      const releaseLocal = local.onInvalidate(once);
      const releaseParent = parent?.onInvalidate(once);
      return () => {
        releaseLocal();
        releaseParent?.();
      };
    },
  });
  return { epoch, handle };
}

function guardedValue<T extends object>(scope: PluginDataScopeHandle, value: T): T {
  const proxies = new WeakMap<object, object>();
  const wrap = (target: object): object => {
    const cached = proxies.get(target);
    if (cached !== undefined) {
      return cached;
    }
    // 使用独立 facade，而不是直接代理平台对象。插件宿主经常冻结端口；直接代理
    // frozen target 时，返回带 epoch guard 的方法包装会违反 Proxy invariant。
    const proxy = new Proxy(Object.create(null) as object, {
      get(_facade, key) {
        scope.assertActive();
        const found = Reflect.get(target, key, target) as unknown;
        if (typeof found === 'function') {
          return (...args: readonly unknown[]) => {
            scope.assertActive();
            return Reflect.apply(found, target, args);
          };
        }
        return typeof found === 'object' && found !== null ? wrap(found) : found;
      },
    });
    proxies.set(target, proxy);
    return proxy;
  };
  return wrap(value) as T;
}

export function platformAccess<K extends PluginDataScopeKind>(
  kind: K,
  scope: PluginDataScopeHandle,
  capabilities: Readonly<Record<string, object>>,
): PluginPlatformAccess<K> {
  return Object.freeze({
    kind,
    capability<T extends object>(id: string): T | undefined {
      scope.assertActive();
      const value = capabilities[id];
      return value === undefined ? undefined : guardedValue(scope, value as T);
    },
  });
}
