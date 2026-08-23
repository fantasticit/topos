/**
 * **自带技能的正文点名的那些脚本，模型真的够得着**（`topos-expert-market` 第 5 步）。
 *
 * 一份 Agent Skill 的通行形态是「`SKILL.md` + `scripts/`」，正文里写的是
 * `python scripts/office/unpack.py …` 这种**相对 `SKILL_ROOT`** 的路径。模型没有任何
 * 办法自己推出那个根——技能可能来自用户家目录、可能来自包自带资产、这一批来自专家包，
 * 三处的绝对路径互不相干。`SkillSource.dirOf` 就是回答这一问的那一格，
 * `Skill` 工具把它接在正文后面（`SKILL_ROOT=…`），子文件也只经它读。
 *
 * 这条链上有两处**都不报错**的断点，本文件各钉一条：
 *
 *  1. **命名空间那一层把 `dirOf` 吃掉。** `namespacedSkillSource` 是可选方法的包装，
 *     少接一个 `dirOf` 的后果是「正文取得到、`SKILL_ROOT` 那一行没有了」——模型于是
 *     照着相对路径去 `Read`，被工作区边界顶回来，然后从工具的失败里才得知这件事。
 *  2. **目录取到了，而那个脚本压根没进仓。** 上一轮只搬了正文，`references/` 与
 *     `scripts/` 整棵子树一个字节都没进来（那一轮的 tasks.md 已知口子 ⑪）。
 *     「函数有返回值」在这条判据上什么都不证明，**判据是那个文件真的在**。
 *
 * 顺带钉住作用域的另一半：**没召唤时连目录都问不出来**。只断言「清单里没有」挡不住
 * 一个仍然答得出 `dirOf` 的实现，而那一格正是子文件读取的入口。
 */
import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { builtinExpertPackages } from '@topos/experts';
import { skillsFollowingSummon, type SkillSource } from '@topos/plugin-skill';

import { EXPERT_PACKAGE_DEFAULTS } from '@/expert-package-defaults.js';
import { expertSkillContributionsOf } from '@/expert-package-skills.js';

/** 被召唤的那个包，与它自带的那份技能。**正文里点名了下面那个脚本。** */
const PACKAGE = 'document-skills';
const SKILL = `${PACKAGE}/docx`;
/** `docx/SKILL.md` 正文第 36 行逐字写着 `python scripts/office/unpack.py …`。 */
const NAMED_SCRIPT = path.join('scripts', 'office', 'unpack.py');

/** 常规三层的替身。这里要验的是**专家那一层**，工作区里有什么与它无关。 */
const BASE: SkillSource = {
  load: async (name: string) => (name === 'research' ? '# 工作区自己那份' : null),
  list: async () => ['research'],
};

async function skillsWhenSummoning(namespace: string | null): Promise<SkillSource> {
  const found = await builtinExpertPackages(EXPERT_PACKAGE_DEFAULTS);
  return skillsFollowingSummon(BASE, expertSkillContributionsOf(found.packages), namespace);
}

describe('自带技能的 SKILL_ROOT', () => {
  it('召唤之后，按带命名空间的名字取得到目录，而正文点名的那个脚本真的在里面', async () => {
    const skills = await skillsWhenSummoning(PACKAGE);

    const body = await skills.load(SKILL);
    const dir = await skills.dirOf?.(SKILL);

    // 正文与目录必须同时拿得到：只有正文的话，模型看不到 SKILL_ROOT。
    expect(body).toContain(NAMED_SCRIPT.split(path.sep).join('/'));
    expect(dir).not.toBeNull();
    // **判据是那个文件真的在**，不是"函数有返回值"。
    expect(existsSync(path.join(dir as string, NAMED_SCRIPT))).toBe(true);
  });

  it('目录是这一份技能自己的，不是包根——子文件读取只到这一层为止', async () => {
    const skills = await skillsWhenSummoning(PACKAGE);

    const dir = (await skills.dirOf?.(SKILL)) as string;

    expect(path.basename(dir)).toBe('docx');
    expect(existsSync(path.join(dir, 'SKILL.md'))).toBe(true);
  });

  /**
   * **没召唤时连目录都不给。** 只守清单挡不住一个仍然答得出 `dirOf` 的实现，
   * 而那一格是子文件读取的入口——模型点名 `document-skills/docx` 加一个 `file`
   * 参数就能读到一个它这一轮根本没有召唤的专家带来的文件。
   */
  it('没召唤时正文、目录、清单三处都拿不到它', async () => {
    const skills = await skillsWhenSummoning(null);

    expect(await skills.load(SKILL)).toBeNull();
    expect((await skills.dirOf?.(SKILL)) ?? null).toBeNull();
    expect(await skills.list()).toEqual(['research']);
  });

  /**
   * **召唤了 A 不等于 B 的技能也跟着进来。** 15 个包里 6 组重名，
   * 而多来源叠加那条路的语义是「按名取第一个命中、后面的静默消失」。
   */
  it('召唤了一位，另一位的技能仍然取不到——目录这一格也一样', async () => {
    const skills = await skillsWhenSummoning('ui-designer');

    expect(await skills.load(SKILL)).toBeNull();
    expect((await skills.dirOf?.(SKILL)) ?? null).toBeNull();
    expect(await skills.load('ui-designer/frontend-dev')).not.toBeNull();
  });

  /** 裸名在这一层查无此人——不写前缀就取不到别人的技能，目录同理。 */
  it('裸名取不到正文，也取不到目录', async () => {
    const skills = await skillsWhenSummoning(PACKAGE);

    expect(await skills.load('docx')).toBeNull();
    expect((await skills.dirOf?.('docx')) ?? null).toBeNull();
  });
});
