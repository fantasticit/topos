import { orderPluginCapabilities, type KernelPluginRegistrar } from '@topos/core';
import { capabilityEnabled, type EnvTable } from './config.js';

/** 插件自己声明键与依赖；宿主只解释布尔环境值，不维护能力闭表。 */
export function enabledPluginCapabilities(
  capabilities: KernelPluginRegistrar['capabilities'],
  env: EnvTable,
): ReadonlySet<string> {
  const enabled = new Set<string>();
  for (const contribution of orderPluginCapabilities(
    capabilities.map((entry) => entry.contribution),
  )) {
    if (
      (contribution.envKey === undefined || capabilityEnabled(env, contribution.envKey)) &&
      contribution.requires.every((id) => enabled.has(id))
    ) {
      enabled.add(contribution.id);
    }
  }
  return enabled;
}
