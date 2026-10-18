import type { DeferredGroupRejection, DeferredToolGroup } from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';

import type { DeclaredInternalsSource } from './declared-internals.js';

/** 汇总结果：有效的组交给 core 延迟；撞名的组退回常驻，由 core 按最终工具表决定留不留痕。 */
export interface ResolvedDeferredToolGroups {
  readonly groups: readonly DeferredToolGroup[];
  readonly rejections: readonly DeferredGroupRejection[];
}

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
 * 「已启用」用调用方已有的那一份集合，不另算；顺序按插件 id 码点序、再按声明序。
 *
 * **只做跨插件的那一项检查：组名撞车**。撞车的各方都退回常驻——挑一方赢等于让「展开的是谁」
 * 取决于目录枚举顺序；整次运行失败等于让一个插件的笔误拖垮所有插件。退回的组连同原因交给
 * core：要不要留痕取决于这一组的工具在不在本次运行的最终工具表上，而那张表只有 core 知道。
 * 节 id 存不存在由 core 在装配系统提示词时按实际装进来的节判定（`demoteMissingSections`），
 * 这里不另读一遍盘——两处各判一次，判据迟早分叉。
 */
export function resolveDeferredToolGroups(
  source: DeclaredInternalsSource,
  enabledPluginIds: ReadonlySet<string>,
): ResolvedDeferredToolGroups {
  const manifests = source.plugins
    .filter((plugin) => enabledPluginIds.has(plugin.id))
    .flatMap((plugin) => source.registry?.manifestOf(plugin) ?? [])
    .sort(byPluginId);
  const all = manifests.flatMap(groupsOf);
  const owners = new Map<string, Set<string>>();
  for (const group of all) {
    owners.set(group.key, (owners.get(group.key) ?? new Set()).add(group.owner));
  }
  const groups: DeferredToolGroup[] = [];
  const rejections: DeferredGroupRejection[] = [];
  for (const group of all) {
    const claimants = owners.get(group.key) ?? new Set();
    if (claimants.size > 1) {
      rejections.push(
        Object.freeze({
          group,
          reason: `组名 ${group.key} 同时由 ${[...claimants].join('、')} 声明`,
        }),
      );
    } else {
      groups.push(group);
    }
  }
  return Object.freeze({ groups: Object.freeze(groups), rejections: Object.freeze(rejections) });
}
