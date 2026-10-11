/**
 * 命令行的插件启用策略。**判定一个字都不在这里**：开不开、谁带着谁一起关，唯一判据是
 * `@topos/plugin-runtime` 的 `resolvePluginEnablement`（桌面宿主用的是同一个函数）。
 * 命令行没有落盘的用户偏好，部署方的话只经 manifest 声明的环境变量说出来；都没说时按清单缺省。
 */
import type { ToposPluginManifest } from '@topos/plugin-contract';
import { resolvePluginEnablement, type PluginContributionRegistry } from '@topos/plugin-runtime';

import type { EnvTable } from './config.js';

/**
 * 激活前的单个插件裁决：在整张候选表上求判据再取这一个（依赖级联与「钉死项的必需依赖强制开启」
 * 都要整张表）。只给单个清单时只判它自己那一档。
 */
export function cliPluginEnabled(
  manifest: ToposPluginManifest,
  env: EnvTable,
  candidates: readonly ToposPluginManifest[] = [manifest],
): boolean {
  const { states } = resolvePluginEnablement({ manifests: candidates, environment: env });
  const state = states.find((one) => one.pluginId === manifest.id);
  return candidates.length === 1 ? (state?.selfEnabled ?? false) : (state?.enabled ?? false);
}

/** 一次运行的启用快照与进程启动使用同一判据。 */
export function enabledCliPluginIds(
  registry: PluginContributionRegistry | undefined,
  env: EnvTable,
): ReadonlySet<string> {
  const plugins = registry?.activePlugins() ?? [];
  const manifests = plugins.flatMap((plugin) => {
    const manifest = registry?.manifestOf(plugin);
    return manifest === undefined ? [] : [manifest];
  });
  const { runnable } = resolvePluginEnablement({ manifests, environment: env });
  return new Set(
    plugins
      .filter((plugin) => registry?.manifestOf(plugin) === undefined || runnable.has(plugin.id))
      .map((plugin) => plugin.id),
  );
}
