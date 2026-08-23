/**
 * 专家包自带的技能：**带命名空间、跟着主人走**（`topos-expert-market` 第 5 步）。
 *
 * 这里只做一次转接——把「一个装起来的专家包」翻译成「一份带命名空间的技能贡献」。
 * 两条判定都不在这里：
 *
 *  - **装哪些**由清单说了算（`expert/package.ts` 的 `skillDirs`；磁盘上躺着但没
 *    声明的一个都不算，实物里 `product-strategy-team` 就是这个形态）；
 *  - **谁看得见**由 `skillsFollowingSummon` 说了算（召唤了谁，谁的技能才进目录）。
 *
 * ## 命名空间取包名
 *
 * `<插件id>/<技能名>`。包名即插件 id（`装包与装插件是同一件事`），因此模型在清单里
 * 看到的 `ui-designer/frontend-dev` 与用户在插件页上批准的那一行是同一个名字。
 * 取别的（比如主 agent 名）会让这两处对不上，而对不上时用户没有任何办法判断
 * 「这份技能是谁带来的」。
 */
import {
  createDeclaredSkillSource,
  dormantSkillNames,
  type NamespacedSkillContribution,
} from '@topos/plugin-skill';
import type { LoadedExpertPackage } from '@topos/core';

import { kernelExpertPackagesOf } from './kernel-plugins.js';
import type { ToposHost } from './host.js';

/**
 * 已装起来的专家包 → 它们的自带技能贡献。**一份都没声明的包不占一个位置**：
 * 空贡献会让「另有 N 个技能」那个数字的分母凭空多出来，而它一条都拿不出来。
 */
export function expertSkillContributionsOf(
  packages: readonly LoadedExpertPackage[],
): readonly NamespacedSkillContribution[] {
  return Object.freeze(
    packages
      .filter((one) => one.manifest.skillDirs.length > 0)
      .map((one) => ({
        namespace: one.manifest.id,
        source: createDeclaredSkillSource({ root: one.root, dirs: one.manifest.skillDirs }),
      })),
  );
}

/** `skill.dormant` 的应答：技能页那句话要的两样。 */
export interface DormantExpertSkills {
  /** 「另有 N 个」里的那个 N。 */
  readonly count: number;
  /** 带命名空间的名字（`<插件id>/<技能名>`）。**谁带来的**就写在前缀里。 */
  readonly names: readonly string[];
}

/**
 * **装着、但这一刻一条都看不见**的自带技能。
 *
 * 技能页不属于任何一条会话，因此这里问的是"一个都没召唤时"——那正是用户打开技能页
 * 时的处境。会话里召唤了谁，是 `run-wiring.ts` 那一侧的事，两处问的不是同一个问题。
 */
export async function dormantExpertSkills(host: ToposHost): Promise<DormantExpertSkills> {
  const names = await dormantSkillNames(
    expertSkillContributionsOf(await kernelExpertPackagesOf(host)),
  );
  return { count: names.length, names };
}
