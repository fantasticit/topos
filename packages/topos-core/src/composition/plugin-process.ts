import type { KernelPluginRegistrar } from './kernel-plugins.js';
import type {
  PluginProcessInstallation,
  PluginProcessContext,
  PluginProcessLifecycle,
} from './plugin-contributions.js';
import { PluginScopeInitializationError } from './plugin-scope-error.js';
import { createPluginOwnedResources } from './plugin-owned-resources.js';

function disposerOf(
  installation: Awaited<ReturnType<PluginProcessLifecycle['install']>>,
): (() => void | Promise<void>) | undefined {
  if (installation === undefined) {
    return undefined;
  }
  return typeof installation === 'function'
    ? installation
    : (): void | Promise<void> => installation.dispose();
}

/** 一次 process 生命周期事务；失败回滚全部已安装资源。 */
async function installProcessAttempt(
  registrar: Pick<KernelPluginRegistrar, 'processLifecycles'>,
  context: PluginProcessContext,
  onCreate?: (installation: PluginProcessInstallation) => void,
): Promise<PluginProcessInstallation> {
  const resources = createPluginOwnedResources();
  const handle: PluginProcessInstallation = {
    blockPlugins: resources.blockPlugins,
    revokePlugins: resources.revokePlugins,
    dispose: resources.dispose,
  };
  onCreate?.(handle);
  let pluginId = '';
  let serviceKey = '';
  try {
    for (const owned of registrar.processLifecycles) {
      if (resources.unavailable(owned.pluginId)) {
        continue;
      }
      pluginId = owned.pluginId;
      serviceKey = owned.contribution.id;
      // 生命周期有明确顺序；并发安装会让依赖与回滚顺序变成时序竞赛。
      // eslint-disable-next-line no-await-in-loop
      try {
        await resources.run(
          owned.pluginId,
          async () => owned.contribution.install(context),
          async (installation) => {
            await disposerOf(installation)?.();
          },
        );
      } catch (error) {
        if (!resources.unavailable(owned.pluginId)) {
          throw error;
        }
        await resources.revokePlugins([owned.pluginId]);
      }
    }
  } catch (error: unknown) {
    try {
      await resources.dispose();
    } catch (rollbackError: unknown) {
      throw new PluginScopeInitializationError(
        pluginId,
        serviceKey,
        new AggregateError([error, rollbackError], '插件 process 生命周期安装失败且回滚不完整。'),
      );
    }
    throw new PluginScopeInitializationError(pluginId, serviceKey, error);
  }
  return Object.freeze(handle);
}

/** 组合根可显式隔离失败插件；缺省仍保持整次安装失败的语义。 */
export async function installKernelPluginProcess(
  registrar: Pick<KernelPluginRegistrar, 'processLifecycles'>,
  context: PluginProcessContext,
  options: {
    readonly onCreate?: (installation: PluginProcessInstallation) => void;
    readonly onFailure?: (failure: {
      readonly pluginId: string;
      readonly serviceKey: string;
      readonly error: unknown;
    }) => void | Promise<void>;
  } = {},
): Promise<PluginProcessInstallation> {
  const maximum = registrar.processLifecycles.length + 1;
  const attempted = new Set<string>();
  for (let attempt = 0; attempt < maximum; attempt += 1) {
    try {
      return await installProcessAttempt(registrar, context, options.onCreate);
    } catch (error) {
      if (!(error instanceof PluginScopeInitializationError)) {
        throw error;
      }
      if (!options.onFailure || attempted.has(error.pluginId)) {
        throw error.cause;
      }
      attempted.add(error.pluginId);
      await options.onFailure({ pluginId: error.pluginId, serviceKey: error.serviceKey, error });
    }
  }
  throw new Error('插件 process 生命周期隔离未能收敛。');
}
