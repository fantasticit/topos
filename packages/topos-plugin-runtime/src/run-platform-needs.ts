import type { PluginRunContribution } from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';

function runContributionOf(value: unknown): PluginRunContribution | undefined {
  return typeof value === 'object' && value !== null ? (value as PluginRunContribution) : undefined;
}

/** 最终启用的 run 贡献是否请求派生执行体写根；平台不维护插件白名单。 */
export function pluginRunNeedsDelegatedWritableRoots(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
): boolean {
  return (registry?.list('run') ?? []).some((record) => {
    if (enabledPluginIds !== undefined && !enabledPluginIds.has(record.plugin.id)) {
      return false;
    }
    return runContributionOf(record.value)?.platformNeeds?.delegatedWritableRoots === true;
  });
}
