/**
 * 延迟加载在系统提示词一侧的两件事：把激活组的节剔出装配面、渲染索引行。
 * 节存在性的防御检查在 `deferred-runtime.ts`（缺节的组退回常驻，不抛错）。
 *
 * 节按「所有者 + id」认：插件目录里的节用短 id，单看 id 认不出是谁的
 * （`PromptSection.owner` 由目录加载与代码注册盖上）。
 */
import type { PromptSection } from '../prompt/index.js';

import type { ActiveDeferredGroup, DeferredToolGroup } from './deferred-tools.js';

function ownedBy(section: PromptSection, group: DeferredToolGroup): boolean {
  return section.owner === group.owner && group.sectionIds.includes(section.id);
}

export interface DeferredPromptSplit {
  /** 照常进系统提示词的节。 */
  readonly kept: readonly PromptSection[];
  /** 激活组各自的节，按组名。 */
  readonly deferred: ReadonlyMap<string, readonly PromptSection[]>;
}

/** 只剔激活组的节；未激活的组（本次一件工具都没有）的节照旧按今天的方式装。 */
export function splitDeferredSections(
  sections: readonly PromptSection[],
  active: readonly ActiveDeferredGroup[],
): DeferredPromptSplit {
  const deferred = new Map(
    active.map(({ group }) => [group.key, sections.filter((section) => ownedBy(section, group))]),
  );
  const taken = new Set([...deferred.values()].flat());
  return { kept: sections.filter((section) => !taken.has(section)), deferred };
}

/** 索引：一组一行，`- <标题>（<组名>）：<摘要>`。 */
export function deferredCapabilityIndexOf(active: readonly ActiveDeferredGroup[]): string {
  return active.map(({ group }) => `- ${group.title}（${group.key}）：${group.summary}`).join('\n');
}
