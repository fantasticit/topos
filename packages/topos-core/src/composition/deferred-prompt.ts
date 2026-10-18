/**
 * 延迟加载在系统提示词一侧的三件事：节存在性校验、把激活组的节剔出装配面、渲染索引行。
 *
 * 节按「所有者 + id」认：插件目录里的节用短 id，单看 id 认不出是谁的
 * （`PromptSection.owner` 由目录加载与代码注册盖上）。
 */
import type { PromptSection } from '../prompt/index.js';

import type { ActiveDeferredGroup, DeferredToolGroup } from './deferred-tools.js';
import { CompositionError } from './errors.js';

function ownedBy(section: PromptSection, group: DeferredToolGroup): boolean {
  return section.owner === group.owner && group.sectionIds.includes(section.id);
}

/**
 * D7（fail-closed）：组引用的节 id 在所有者的提示词目录里根本不存在 → 当场报错。
 *
 * 「节存在但 `when` 为假」不在此列：那是运行状态，组内那一节不送达即可。
 * 校验**全部**配置的组，不只激活的那几组——拼错的 id 不该等到某次运行恰好激活才响。
 */
export function assertDeferredSectionsExist(
  sections: readonly PromptSection[],
  groups: readonly DeferredToolGroup[],
): void {
  for (const group of groups) {
    for (const id of group.sectionIds) {
      if (!sections.some((section) => section.owner === group.owner && section.id === id)) {
        throw new CompositionError(
          'DEFERRED_SECTION_NOT_FOUND',
          `DEFERRED_SECTION_NOT_FOUND：延迟加载组 ${group.key} 引用的节 ${id} 不在 ${group.owner} 的提示词目录里。`,
        );
      }
    }
  }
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
