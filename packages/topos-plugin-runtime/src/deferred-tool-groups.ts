import type { DeferredToolGroup } from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';

import type { DeclaredInternalsSource } from './declared-internals.js';

function byPluginId(left: ToposPluginManifest, right: ToposPluginManifest): number {
  // 不用 localeCompare：它随进程区域设置变，顺序一变索引行的顺序与提示词指纹就变。
  if (left.id === right.id) {
    return 0;
  }
  return left.id < right.id ? -1 : 1;
}

function groupsOf(manifest: ToposPluginManifest): readonly DeferredToolGroup[] {
  return (manifest.declares.deferred ?? []).map((declared) =>
    Object.freeze({
      key: declared.id,
      title: declared.title ?? manifest.capability.title,
      summary: declared.summary,
      owner: manifest.id,
      toolNames: declared.tools,
      sectionIds: declared.prompts,
    }),
  );
}

/**
 * 已启用插件在 manifest 里声明的延迟加载组，汇总成 core 的纯数据 `DeferredToolGroup`。
 *
 * 与 `declaredInternalsOfSnapshot` 同形：「已启用」用调用方已有的那一份集合，不另算；
 * 顺序按插件 id 码点序、再按声明序。组名跨插件撞车即拒——组名进加载工具的入参与会话日志，
 * 挑一个赢等于让「展开的是谁」取决于目录枚举顺序。
 */
export function deferredToolGroupsOfSnapshot(
  source: DeclaredInternalsSource,
  enabledPluginIds: ReadonlySet<string>,
): readonly DeferredToolGroup[] {
  const manifests = source.plugins
    .filter((plugin) => enabledPluginIds.has(plugin.id))
    .flatMap((plugin) => source.registry?.manifestOf(plugin) ?? [])
    .sort(byPluginId);
  const owners = new Map<string, string>();
  const groups = manifests.flatMap(groupsOf);
  for (const group of groups) {
    const owner = owners.get(group.key);
    if (owner !== undefined) {
      throw new Error(
        `DEFERRED_GROUP_KEY_CONFLICT：延迟加载组 ${group.key} 同时由 ${owner} 与 ${group.owner} 声明。`,
      );
    }
    owners.set(group.key, group.owner);
  }
  return Object.freeze(groups);
}
