import type { PluginIdentity } from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';
import { resolvePluginGraph } from './dependency-graph.js';

/** 本次打开作用域要参与的插件代，按清单依赖图排好序；依赖无效即在打开任何钩子前拒绝。 */
export function pluginsFor(
  registry: PluginContributionRegistry,
  enabledPluginIds?: ReadonlySet<string>,
): ReadonlyMap<string, PluginIdentity> {
  const active = registry
    .activePlugins()
    .filter((plugin) => enabledPluginIds === undefined || enabledPluginIds.has(plugin.id));
  const manifested = active.flatMap((plugin) => {
    const manifest = registry.manifestOf(plugin);
    return manifest === undefined ? [] : [manifest];
  });
  const graph = resolvePluginGraph(manifested);
  if (graph.blocked.length > 0) {
    const issue = graph.blocked[0]!;
    throw new Error(
      `插件 ${issue.pluginId} 的数据作用域依赖无效：${issue.code} (${issue.dependencyId})。`,
    );
  }
  const byId = new Map(active.map((plugin) => [plugin.id, plugin]));
  const ordered = [
    ...graph.ordered.map((manifest) => byId.get(manifest.id)!),
    ...active.filter((plugin) => registry.manifestOf(plugin) === undefined),
  ];
  return new Map(ordered.map((plugin) => [plugin.id, plugin]));
}
