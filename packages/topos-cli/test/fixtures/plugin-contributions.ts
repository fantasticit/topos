import { readFile } from 'node:fs/promises';

import type {
  PluginRegistrar,
  RegistrationHandle,
  ToposPluginModule,
} from '@topos/plugin-node-api';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import externalAgentPlugin from '@test-plugin/external-agent';
import subagentPlugin from '@test-plugin/subagent';
import workPlugin from '@test-plugin/work';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

/** CLI Wire 用例使用真实插件入口，只省略磁盘目录发现与授信交互。 */
export async function subagentPluginContributions() {
  return pluginContributions([
    { id: '@topos/plugin-work', module: workPlugin },
    { id: '@topos/plugin-subagent', module: subagentPlugin },
  ]);
}

/** External Agent 的真实 Work slot 组合根，不依赖 CLI 静态 Work fallback。 */
export async function externalAgentPluginContributions() {
  return pluginContributions([
    { id: '@topos/plugin-work', module: workPlugin },
    { id: '@topos/plugin-external-agent', module: externalAgentPlugin },
  ]);
}

async function pluginContributions(
  plugins: readonly { readonly id: string; readonly module: ToposPluginModule }[],
) {
  const registry = createPluginContributionRegistry();
  for (const [index, entry] of plugins.entries()) {
    const packageName = entry.id.slice('@topos/plugin-'.length);
    const manifest = parseToposPluginManifest(
      await readFile(
        new URL(`../../../topos-plugin-${packageName}/package.json`, import.meta.url),
        'utf8',
      ),
    );
    const plugin = { id: entry.id, version: manifest.version, generation: index + 1 };
    const scope = { kind: 'process' as const, id: plugin.id, epoch: 1 };
    const registrar: PluginRegistrar = {
      plugin,
      manifest,
      register(kind, id, value): RegistrationHandle {
        const revoke = registry.register(plugin, kind, id, value);
        return { plugin, scope, contributionKind: kind, contributionId: id, revoke };
      },
    };
    registry.beginActivation(plugin, manifest);
    await entry.module.activate(registrar);
    await registry.completeActivation(plugin);
  }
  return registry;
}
