import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import {
  parsePromptSection,
  type DeferredGroupFallback,
  type DeferredToolGroup,
} from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginIdentity } from '@topos/plugin-node-api';

/** 汇总所需的最小形状；`PluginContributionGenerationSnapshot` 满足它。 */
export interface DeferredToolGroupsSource {
  readonly plugins: readonly PluginIdentity[];
  readonly registry:
    | {
        manifestOf(plugin: PluginIdentity): ToposPluginManifest | undefined;
        list(kind?: string): readonly {
          readonly plugin: { readonly id: string };
          readonly value: unknown;
        }[];
      }
    | undefined;
}

/** 汇总结果：有效的组交给 core 延迟；退回常驻的组带着原因，由 core 写进会话日志留痕。 */
export interface ResolvedDeferredToolGroups {
  readonly groups: readonly DeferredToolGroup[];
  readonly fallbacks: readonly DeferredGroupFallback[];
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

function dirOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const dir = (value as Readonly<Record<string, unknown>>).dir;
  return typeof dir === 'string' ? dir : undefined;
}

/** 一个插件登记的提示词目录里全部节 id；目录读不了或某个文件解析不了，就当它不在。 */
function sectionIdsOf(source: DeferredToolGroupsSource, pluginId: string): ReadonlySet<string> {
  const ids = new Set<string>();
  const dirs = (source.registry?.list('prompt') ?? [])
    .filter((record) => record.plugin.id === pluginId)
    .flatMap((record) => dirOf(record.value) ?? []);
  for (const dir of new Set(dirs)) {
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((name) => name.endsWith('.md'));
    } catch {
      continue;
    }
    for (const name of names) {
      try {
        const file = path.join(dir, name);
        ids.add(parsePromptSection(file, readFileSync(file, 'utf8')).id);
      } catch {
        // 解析不了的节由装配那一侧照常报；这里只回答「这个 id 在不在」。
      }
    }
  }
  return ids;
}

function missingSection(
  source: DeferredToolGroupsSource,
  group: DeferredToolGroup,
): string | undefined {
  if (group.sectionIds.length === 0) {
    return undefined;
  }
  const ids = sectionIdsOf(source, group.owner);
  return group.sectionIds.find((id) => !ids.has(id));
}

/**
 * 已启用插件在 manifest 里声明的延迟加载组，汇总成 core 的纯数据 `DeferredToolGroup`。
 *
 * 「已启用」用调用方已有的那一份集合，不另算；顺序按插件 id 码点序、再按声明序。
 *
 * **声明写错不能无声，但只影响写错的那个插件**：组引用的节 id 不在插件自己登记的提示词目录里、
 * 或组名与别的插件撞车（撞车的各方都退），这一组退回常驻加载——工具照常从第一步起在表上，
 * 节照常进系统提示词——并带着原因交给 core 写进会话日志。挑一方赢等于让「展开的是谁」取决于
 * 目录枚举顺序；整次运行失败等于让一个插件的笔误拖垮所有插件。
 */
export function resolveDeferredToolGroups(
  source: DeferredToolGroupsSource,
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
  const fallbacks: DeferredGroupFallback[] = [];
  for (const group of all) {
    const claimants = owners.get(group.key) ?? new Set();
    const missing = missingSection(source, group);
    if (claimants.size > 1) {
      fallbacks.push({
        key: group.key,
        owner: group.owner,
        reason: `组名 ${group.key} 同时由 ${[...claimants].join('、')} 声明`,
      });
    } else if (missing !== undefined) {
      fallbacks.push({
        key: group.key,
        owner: group.owner,
        reason: `引用的节 ${missing} 不在该插件登记的提示词目录里`,
      });
    } else {
      groups.push(group);
    }
  }
  return Object.freeze({
    groups: Object.freeze(groups),
    fallbacks: Object.freeze(fallbacks.map((one) => Object.freeze(one))),
  });
}
