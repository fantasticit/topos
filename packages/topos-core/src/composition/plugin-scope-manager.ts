import type { KernelPluginRegistrar } from './kernel-plugins.js';
import type { PluginScopeContext, PluginScopeInstallation } from './plugin-contributions.js';
import { createKernelPluginScope } from './plugin-scopes.js';
import { PluginScopeInitializationError } from './plugin-scope-error.js';

export interface PluginScopeManager {
  affectedOwners(owner: string): readonly string[];
  revokePlugin(owner: string): Promise<void>;
  interrupt(context: PluginScopeContext, reason: string): void;
  open(context: PluginScopeContext): Promise<PluginScopeInstallation>;
  release(context: PluginScopeContext): Promise<void>;
  dispose(): Promise<void>;
}

function parentOf(context: PluginScopeContext): PluginScopeContext | undefined {
  switch (context.level) {
    case 'run':
      return context.session;
    case 'session':
      return context.workspace;
    case 'workspace':
      return context.process;
    case 'process':
      return undefined;
  }
}

function withinScope(context: PluginScopeContext, ancestor: PluginScopeContext): boolean {
  let current: PluginScopeContext | undefined = context;
  while (current) {
    if (current === ancestor) {
      return true;
    }
    current = parentOf(current);
  }
  return false;
}

function scopeReleaser(
  installed: Map<PluginScopeContext, Promise<PluginScopeInstallation>>,
  active: Map<PluginScopeContext, PluginScopeInstallation>,
  closing: Set<PluginScopeContext>,
) {
  return async (context: PluginScopeContext): Promise<void> => {
    const descendants = [...installed.keys()].filter((one) => withinScope(one, context)).reverse();
    descendants.forEach((one) => closing.add(one));
    const errors: unknown[] = [];
    try {
      for (const one of descendants) {
        const pending = installed.get(one);
        if (!pending) {
          continue;
        }
        try {
          const scope = await pending;
          // 保留正在关闭的实例：并发释放复用 scope.dispose 的 Promise，撤销仍能等待其资源账本。
          await scope.dispose();
        } catch (error) {
          errors.push(error);
        } finally {
          installed.delete(one);
          active.delete(one);
        }
      }
    } finally {
      descendants.forEach((one) => closing.delete(one));
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, '插件作用域释放失败。');
    }
  };
}

/** 组合根持有安装句柄；上下文与服务解析器本身始终只向上引用。 */
export function createKernelPluginScopeManager(
  registrar: Pick<KernelPluginRegistrar, 'scopedServices'>,
  options: {
    readonly onFailure?: (failure: {
      readonly pluginId: string;
      readonly serviceKey: string;
      readonly error: unknown;
    }) => void | Promise<void>;
  } = {},
): PluginScopeManager {
  const installed = new Map<PluginScopeContext, Promise<PluginScopeInstallation>>();
  const active = new Map<PluginScopeContext, PluginScopeInstallation>();
  const closing = new Set<PluginScopeContext>();
  const revoked = new Set<string>();
  const knownServices = [...registrar.scopedServices];
  const affectedOwners = (owner: string) =>
    serviceDependentOwners([...knownServices, ...registrar.scopedServices], owner);
  let disposed = false;
  let disposal: Promise<void> | undefined;
  const open = (context: PluginScopeContext): Promise<PluginScopeInstallation> => {
    if (disposed || context.disposed || [...closing].some((one) => withinScope(context, one))) {
      return Promise.reject(new Error('插件作用域已关闭。'));
    }
    const existing = installed.get(context);
    if (existing) {
      return existing;
    }
    const parentContext = parentOf(context);
    const parent = parentContext === undefined ? undefined : open(parentContext);
    const pending = (async () => {
      const parentScope = parent === undefined ? undefined : await parent;
      const attempted = new Set<string>();
      while (!disposed) {
        try {
          const scope = await createKernelPluginScope(registrar, {
            scope: context.level,
            context,
            revoked,
            onCreate: (scope) => {
              active.set(context, scope);
            },
            ...(parentScope ? { parent: parentScope } : {}),
          });
          active.set(context, scope);
          return scope;
        } catch (error) {
          if (error instanceof PluginScopeInitializationError && revoked.has(error.pluginId)) {
            continue;
          }
          if (
            !(error instanceof PluginScopeInitializationError) ||
            options.onFailure === undefined ||
            attempted.has(error.pluginId)
          ) {
            throw error;
          }
          attempted.add(error.pluginId);
          await options.onFailure({
            pluginId: error.pluginId,
            serviceKey: error.serviceKey,
            error,
          });
        }
      }
      throw new Error('插件作用域已关闭。');
    })();
    installed.set(context, pending);
    return pending;
  };
  const release = scopeReleaser(installed, active, closing);
  return {
    affectedOwners,
    revokePlugin: (owner) => revokeScopeOwners(active, revoked, affectedOwners(owner)),
    interrupt(context, reason): void {
      active.get(context)?.interrupt(reason);
    },
    open,
    release,
    dispose(): Promise<void> {
      if (disposal) {
        return disposal;
      }
      disposed = true;
      disposal = (async () => {
        const errors: unknown[] = [];
        for (const context of [...installed.keys()].reverse()) {
          try {
            await release(context);
          } catch (error) {
            errors.push(error);
          }
        }
        if (errors.length > 0) {
          throw new AggregateError(errors, '插件生命周期释放失败。');
        }
      })();
      return disposal;
    },
  };
}

function serviceDependentOwners(
  entries: KernelPluginRegistrar['scopedServices'],
  owner: string,
): readonly string[] {
  const owners = new Set([owner]);
  for (const current of owners) {
    const keys = new Set(
      entries.filter((one) => one.pluginId === current).map((one) => one.contribution.key),
    );
    for (const entry of entries) {
      if (entry.contribution.dependencies?.some((key) => keys.has(key))) {
        owners.add(entry.pluginId);
      }
    }
  }
  return [...owners];
}

async function revokeScopeOwners(
  active: Map<PluginScopeContext, PluginScopeInstallation>,
  revoked: Set<string>,
  owners: readonly string[],
): Promise<void> {
  owners.forEach((one) => revoked.add(one));
  const scopes = [...active.entries()]
    .sort(([left], [right]) => {
      const levels = ['process', 'workspace', 'session', 'run'];
      return levels.indexOf(right.level) - levels.indexOf(left.level);
    })
    .map(([, scope]) => scope);
  scopes.forEach((scope) => scope.blockPlugins(owners));
  const errors: unknown[] = [];
  for (const scope of scopes) {
    try {
      await scope.revokePlugins(owners);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) {
    throw new AggregateError(errors, '插件所有者释放失败。');
  }
}
