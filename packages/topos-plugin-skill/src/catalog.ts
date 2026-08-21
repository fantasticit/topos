/**
 * 技能清单：名字 + 一句话适用时机，**给模型看的那一份**。
 *
 * ## 为什么必须有这个
 *
 * `56-skills.md` 一直在说"先看清单里的元数据（名字、适用时机），匹配了再用 `Skill`
 * 取正文"——而在此之前**根本没有清单**：`SkillSource.list()` 只给名字。模型唯一能
 * 看到技能名的时机，是它**已经拼错了一个名字之后**那条报错。于是装多少技能都是死的：
 * 模型不知道它们存在，也就永远不会去取。
 *
 * ## 只放描述，不放正文
 *
 * 清单存在的意义是让模型**决定取不取**。把正文灌进去，"取"这一步就没有了，
 * 而每一份技能正文都会挤占上下文——那正是按名加载这套机制要避免的事。
 *
 * ## 抠描述那一半仍在 core
 *
 * `catalogOf` / `describeAsset` 是**资产的通用形状**（专家那一批也用它），
 * 与"技能"这个概念无关，因此留在 `@topos/core`。这里只是把技能那一档的空表措辞
 * 定下来——它是本包的事：模型据这句话知道"不是我没找到，是真的没有"。
 */
import { catalogOf } from '@topos/core';

import type { SkillSource } from './ports.js';

export function skillCatalogOf(skills: SkillSource): Promise<string> {
  return catalogOf(skills, { empty: '（这个工作区还没有登记任何技能。）' });
}
