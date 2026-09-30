import type { PluginScopeIdentity, PluginScopeKind } from '@topos/plugin-node-api';

export class ScopeExpiredError extends Error {
  readonly code = 'SCOPE_EXPIRED';

  constructor(scope: PluginScopeIdentity) {
    super(`作用域 ${scope.kind}:${scope.id} 已失效。`);
    this.name = 'ScopeExpiredError';
  }
}

export interface ScopeEpochHandle {
  assertActive(): PluginScopeIdentity;
}

export interface ScopeEpochController {
  readonly current: PluginScopeIdentity;
  handle(): ScopeEpochHandle;
  expire(): PluginScopeIdentity;
}

export function createScopeEpoch(kind: PluginScopeKind, id: string): ScopeEpochController {
  let epoch = 0;
  let active = true;

  function identity(): PluginScopeIdentity {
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
      });
    },
    expire() {
      if (active) {
        active = false;
        epoch += 1;
      }
      return identity();
    },
  };
}
