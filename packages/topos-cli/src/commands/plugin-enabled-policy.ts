import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

import { capabilityEnabled, type EnvTable } from './config.js';

/** CLI 部署策略只解释 manifest 自己声明的环境门闩，不维护插件 id 对照表。 */
export function cliPluginEnabled(manifest: ToposPluginManifest, env: EnvTable): boolean {
  const key = manifest.capability.environmentKey;
  if (key === undefined || env[key] === undefined) {
    return manifest.capability.defaultEnabled;
  }
  return capabilityEnabled(env, key);
}

/** 一次运行的启用快照与进程启动使用同一部署策略。 */
export function enabledCliPluginIds(
  registry: PluginContributionRegistry | undefined,
  env: EnvTable,
): ReadonlySet<string> {
  return new Set(
    (registry?.activePlugins() ?? [])
      .filter((plugin) => {
        const manifest = registry?.manifestOf(plugin);
        return manifest === undefined || cliPluginEnabled(manifest, env);
      })
      .map((plugin) => plugin.id),
  );
}
