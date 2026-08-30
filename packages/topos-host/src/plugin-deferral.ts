import type { KernelPluginRegistrar } from '@topos/core';

/** 新增资源 owner 及同批依赖它的能力必须整包延期，不能留下缺少地基的半套贡献。 */
export function pluginOwnersNeedingRestart(
  registry: KernelPluginRegistrar,
  candidates: ReadonlySet<string>,
): ReadonlySet<string> {
  const pending = new Set(
    [...registry.processLifecycles, ...registry.scopedServices, ...registry.runtimeContexts]
      .filter((one) => candidates.has(one.pluginId))
      .map((one) => one.pluginId),
  );
  const unavailable = new Set<string>();
  for (const owner of pending) {
    for (const capability of registry.capabilities.filter((one) => one.pluginId === owner)) {
      unavailable.add(capability.contribution.id);
    }
    for (const capability of registry.capabilities) {
      if (
        candidates.has(capability.pluginId) &&
        capability.contribution.requires.some((id) => unavailable.has(id))
      ) {
        pending.add(capability.pluginId);
      }
    }
  }
  return pending;
}
