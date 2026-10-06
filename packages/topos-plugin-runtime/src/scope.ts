import type { PluginDataScopeKind, PluginScopeKind } from '@topos/plugin-node-api';

export interface ScopeEpochIdentity {
  readonly kind: PluginScopeKind | PluginDataScopeKind;
  readonly id: string;
  readonly epoch: number;
}

export class ScopeExpiredError extends Error {
  readonly code = 'SCOPE_EXPIRED';

  constructor(scope: ScopeEpochIdentity) {
    super(`作用域 ${scope.kind}:${scope.id} 已失效。`);
    this.name = 'ScopeExpiredError';
  }
}

export interface ScopeEpochHandle {
  assertActive(): ScopeEpochIdentity;
  onInvalidate(listener: () => void): () => void;
}

export interface ScopeEpochController {
  readonly current: ScopeEpochIdentity;
  handle(): ScopeEpochHandle;
  expire(): ScopeEpochIdentity;
}

export function createScopeEpoch(
  kind: PluginScopeKind | PluginDataScopeKind,
  id: string,
): ScopeEpochController {
  let epoch = 0;
  let active = true;
  const listeners = new Set<() => void>();

  function identity(): ScopeEpochIdentity {
    return Object.freeze({ kind, id, epoch });
  }

  return {
    get current() {
      return identity();
    },
    handle() {
      const captured = identity();
      return Object.freeze({
        assertActive() {
          if (!active || captured.epoch !== epoch) {
            throw new ScopeExpiredError(captured);
          }
          return captured;
        },
        onInvalidate(listener: () => void) {
          if (!active || captured.epoch !== epoch) {
            listener();
            return () => undefined;
          }
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      });
    },
    expire() {
      if (active) {
        active = false;
        epoch += 1;
        const invalidations = [...listeners];
        listeners.clear();
        for (const listener of invalidations) {
          try {
            listener();
          } catch {
            // 失效通知只负责同步封口；一个消费者不得阻断其余平台资源失效。
          }
        }
      }
      return identity();
    },
  };
}
