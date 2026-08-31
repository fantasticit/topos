import type { KernelPluginRegistrar } from './kernel-plugins.js';
import { PluginScopeInitializationError } from './plugin-scope-error.js';
import { createPluginOwnedResources } from './plugin-owned-resources.js';
import {
  PLUGIN_SCOPE_LEVELS,
  type PluginScopeContext,
  type PluginScopeInstallation,
  type PluginScopeLevel,
  type PluginServiceResolver,
} from './plugin-contributions.js';

export interface PluginScopeOptions {
  readonly scope: PluginScopeLevel;
  readonly context: PluginScopeContext;
  readonly parent?: PluginScopeInstallation;
  readonly revoked?: ReadonlySet<string>;
  readonly onCreate?: (scope: PluginScopeInstallation) => void;
}

class InstalledPluginScope implements PluginScopeInstallation {
  readonly scope: PluginScopeLevel;
  private readonly entries: KernelPluginRegistrar['scopedServices'];
  private readonly values = new Map<string, unknown>();
  private readonly interrupts: { owner: string; handler: (reason: string) => void }[] = [];
  private readonly resources = createPluginOwnedResources();
  private disposed = false;
  private disposal?: Promise<void>;

  constructor(
    registrar: Pick<KernelPluginRegistrar, 'scopedServices'>,
    private readonly options: PluginScopeOptions,
  ) {
    this.scope = options.scope;
    this.entries = registrar.scopedServices.filter(
      (one) => one.contribution.scope === options.scope && !options.revoked?.has(one.pluginId),
    );
  }

  readonly onDispose = (cleanup: () => void | Promise<void>): void => {
    if (this.disposed) {
      throw new Error('插件作用域已关闭。');
    }
    this.resources.add('', cleanup);
  };

  onInterrupt(handler: (reason: string) => void): void {
    if (this.disposed) {
      throw new Error('插件作用域已关闭。');
    }
    this.interrupts.push({ owner: '', handler });
  }

  interrupt(reason: string): void {
    const errors: unknown[] = [];
    for (const { owner, handler } of [...this.interrupts]) {
      if (this.resources.unavailable(owner)) {
        continue;
      }
      try {
        handler(reason);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, '插件作用域中止通知失败。');
    }
  }

  dispose(): Promise<void> {
    if (this.disposal) {
      return this.disposal;
    }
    this.disposed = true;
    this.interrupts.splice(0);
    this.values.clear();
    this.disposal = this.resources.dispose();
    return this.disposal;
  }

  blockPlugins(owners: readonly string[]): void {
    this.resources.blockPlugins(owners);
  }

  async revokePlugins(owners: readonly string[]): Promise<void> {
    this.blockPlugins(owners);
    for (let index = this.interrupts.length - 1; index >= 0; index -= 1) {
      if (owners.includes(this.interrupts[index]!.owner)) {
        this.interrupts.splice(index, 1);
      }
    }
    for (const entry of this.entries) {
      if (owners.includes(entry.pluginId)) {
        this.values.delete(entry.contribution.key);
      }
    }
    await this.resources.revokePlugins(owners);
  }

  forPlugin(owner: string): PluginServiceResolver {
    return {
      install: (create) => this.resources.run(owner, create),
      resolve: (key) => {
        if (this.resources.unavailable(owner)) {
          return Promise.reject(new Error(`插件 ${owner} 已撤销。`));
        }
        return this.resolve(key);
      },
      onDispose: (cleanup) => this.resources.add(owner, cleanup),
      onInterrupt: (handler) => {
        if (this.resources.unavailable(owner)) {
          throw new Error(`插件 ${owner} 已撤销。`);
        }
        this.interrupts.push({ owner, handler });
      },
    };
  }

  async resolve<T = unknown>(key: string, stack: readonly string[] = []): Promise<T> {
    if (this.disposed || this.options.context.disposed) {
      throw new Error('插件作用域已关闭。');
    }
    if (stack.includes(key)) {
      throw new Error(`插件服务循环依赖：${[...stack, key].join(' → ')}。`);
    }
    const owned = this.entries.find((one) => one.contribution.key === key);
    if (!owned) {
      if (this.options.parent) {
        return this.options.parent.resolve<T>(key);
      }
      throw new Error(`当前及上层作用域没有服务 ${key}。`);
    }
    if (this.resources.unavailable(owned.pluginId) || this.options.revoked?.has(owned.pluginId)) {
      throw new Error(`插件 ${owned.pluginId} 已撤销。`);
    }
    if (this.values.has(key)) {
      return this.values.get(key) as T;
    }
    const service = owned.contribution;
    const dependencies = service.dependencies ?? [];
    const services: PluginServiceResolver = {
      ...this.forPlugin(owned.pluginId),
      resolve: async <Value = unknown>(dependency: string): Promise<Value> => {
        if (!dependencies.includes(dependency)) {
          throw new Error(`服务 ${key} 未声明依赖 ${dependency}。`);
        }
        return this.resolve<Value>(dependency, [...stack, key]);
      },
    };
    try {
      for (const dependency of dependencies) {
        await services.resolve(dependency);
      }
      const value = await this.resources.run(
        owned.pluginId,
        async () => service.create(this.options.context, services),
        service.dispose,
      );
      if (this.resources.unavailable(owned.pluginId)) {
        throw new Error(`插件 ${owned.pluginId} 已撤销。`);
      }
      this.values.set(key, value);
      return value as T;
    } catch (error) {
      throw error instanceof PluginScopeInitializationError
        ? error
        : new PluginScopeInitializationError(owned.pluginId, key, error);
    }
  }

  async initialize(): Promise<void> {
    for (const owned of this.entries) {
      if (this.resources.unavailable(owned.pluginId) || this.options.revoked?.has(owned.pluginId)) {
        continue;
      }
      await this.resolve(owned.contribution.key);
    }
  }
}

/** 只有本层持有上层；工厂只能取声明的依赖，无法通过解析器越过层级。 */
export async function createKernelPluginScope(
  registrar: Pick<KernelPluginRegistrar, 'scopedServices'>,
  options: PluginScopeOptions,
): Promise<PluginScopeInstallation> {
  if (
    options.context.level !== options.scope ||
    (options.parent &&
      PLUGIN_SCOPE_LEVELS.indexOf(options.parent.scope) >=
        PLUGIN_SCOPE_LEVELS.indexOf(options.scope))
  ) {
    throw new TypeError('插件作用域层级不匹配。');
  }
  const scope = new InstalledPluginScope(registrar, options);
  options.onCreate?.(scope);
  try {
    await scope.initialize();
    return scope;
  } catch (error) {
    try {
      await scope.dispose();
    } catch (cleanup) {
      const combined = new AggregateError([error, cleanup], '插件作用域安装失败且回滚发生错误。');
      throw error instanceof PluginScopeInitializationError
        ? new PluginScopeInitializationError(error.pluginId, error.serviceKey, combined)
        : combined;
    }
    throw error;
  }
}
