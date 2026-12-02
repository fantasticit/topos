import { ToposHost as RuntimeToposHost, type HostOptions } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { localEnginesPlugin } from '@topos/plugin-local-engines';
import type { PluginRegistrar, RegistrationHandle } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { EXTERNAL_AGENT_OWNER } from './external-engine-submit.js';
import { OFFICIAL_PLUGIN_CATALOG } from './official-plugin-catalog.js';

/** 需要随仓插件行为的纵向用例统一从真实 manifest 夹具装配宿主。 */
export class ToposHost extends RuntimeToposHost {
  constructor(options: HostOptions) {
    super({
      ...options,
      pluginContributions: options.pluginContributions ?? externalPluginContributions(),
    });
    installPluginCatalog(this, OFFICIAL_PLUGIN_CATALOG);
  }
}

/** 测试仍走真实插件入口；只省略文件系统 catalog 发现。 */
function externalPluginContributions() {
  const registry = createPluginContributionRegistry();
  const plugin = { id: EXTERNAL_AGENT_OWNER, version: '0.0.1', generation: 1 };
  const scope = { kind: 'process' as const, id: plugin.id, epoch: 1 };
  const registrar: PluginRegistrar = {
    plugin,
    manifest: {} as never,
    register(kind, id, value): RegistrationHandle {
      const revoke = registry.register(plugin, kind, id, value);
      return { plugin, scope, contributionKind: kind, contributionId: id, revoke };
    },
  };
  const activation = localEnginesPlugin.activate(registrar);
  if (activation instanceof Promise) {
    throw new Error('测试插件入口不得异步激活。');
  }
  return registry;
}
