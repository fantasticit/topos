/**
 * **接进一次运行的那几样**：配置口袋 → 来源 → 工具贡献 → 标志 → 变量。
 *
 * 这五样必须**同进同出**，而它们各自的失败形态不一样，只有一个是响的：
 *
 *  - 给了键没给工具贡献 → 提示词教模型用 `Skill`，工具表里没有它。**不响**。
 *  - 给了工具贡献没给键 → 工具贡献自己返回空表（判据在 `skillSourceFor` 里），
 *    与"整块不装"逐字相同。这是有意的：判据只此一处。
 *  - 标志与工具贡献分家 → 同上第一条。
 *  - 目录加了标志没声明 → `UNKNOWN_FLAG`，整份提示词装不出来。**响的**。
 *
 * 因此这里的判据一律落在「同一份 `config` 下，标志与工具面同真同假」上——
 * 与 `@topos/plugin-artifact` 的 `artifact-flag-tool-parity.test.ts` 同一形状。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { SKILL_TOOL_NAME } from '@/tool';
import type { SkillSource } from '@/ports';
import {
  SKILL_ROSTER_VAR,
  SKILL_CONFIG_KEY,
  SKILL_PROMPT_FLAG,
  skillConfigOf,
  skillPromptFlags,
  skillPromptVars,
  skillSourceFor,
  skillToolExtension,
  workspaceSkillSource,
} from '@/runtime';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const injected: SkillSource = {
  list: () => Promise.resolve(['只有我']),
  load: (name) => Promise.resolve(name === '只有我' ? '正文' : null),
};

/** 工具贡献这次装出来的工具名。**这就是模型看得见的那一面**。 */
function contributedNames(one: AgentFixture, extensions?: Record<string, unknown>): string[] {
  const tools = skillToolExtension()({
    run: one.run,
    config: extensions === undefined ? {} : { extensions },
  } as Parameters<ReturnType<typeof skillToolExtension>>[0]);
  return tools.map((tool) => tool.name);
}

describe('这个部署认不认技能', () => {
  it('配置口袋里没有那个键 → 一件都不装：没有工具、标志为假', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    expect(skillConfigOf({})).toBeUndefined();
    expect(contributedNames(fixture)).toEqual([]);
    expect(skillPromptFlags({})[SKILL_PROMPT_FLAG]).toBe(false);
  });

  it('给了那个键 → 工具装上，标志同时为真', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const extensions = { [SKILL_CONFIG_KEY]: {} };

    expect(contributedNames(fixture, extensions)).toEqual([SKILL_TOOL_NAME]);
    expect(skillPromptFlags({ extensions })[SKILL_PROMPT_FLAG]).toBe(true);
  });

  /**
   * **判据只此一处**：标志与工具面读的必须是同一句话。
   *
   * 分开写两份判定的后果是「提示词说你有 `Skill`、工具表里没有」，而模型会照着
   * 说明去调一个不存在的工具。这条逐个配置过一遍，不靠上面两条各断一半。
   */
  it('标志与工具面在每一种配置下都同真同假', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    for (const extensions of [{}, { [SKILL_CONFIG_KEY]: {} }, { 别的插件: {} }]) {
      const hasTool = contributedNames(fixture, extensions).includes(SKILL_TOOL_NAME);
      const flag = skillPromptFlags({ extensions })[SKILL_PROMPT_FLAG];

      expect({ extensions, hasTool, flag }).toEqual({ extensions, hasTool: flag, flag });
    }
  });
});

describe('这次运行按哪一份来源取技能', () => {
  it('配置口袋里给了来源 → 就用它，不叠内置', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const source = skillSourceFor(fixture.workspace, {
      extensions: { [SKILL_CONFIG_KEY]: { skills: injected } },
    });

    expect(await source?.list()).toEqual(['只有我']);
  });

  it('没给来源 → 落到三层叠加的那一份，包自带的看得见', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const source = skillSourceFor(fixture.workspace, { extensions: { [SKILL_CONFIG_KEY]: {} } });

    expect(await source?.list()).toContain('reviewing');
  });

  it('整块没装 → 一份来源都不给，而不是给一份空的', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    expect(skillSourceFor(fixture.workspace, {})).toBeUndefined();
  });

  /**
   * **同一个工作区问几次都是同一份。**
   *
   * 记一份是省事不是同一性要求（`overlaySource` 是纯装饰，造两份行为逐字相同），
   * 但 `control.ts` / `skill.ts` 那几条路径每问一次就新建三个 Node 来源是白花的。
   * 判据落在"是同一个对象"上——落在"两次列出来一样"上没有区分力。
   */
  it('同一个工作区取到的是同一份来源，不是每次现造', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    expect(workspaceSkillSource(fixture.workspace)).toBe(workspaceSkillSource(fixture.workspace));
  });
});

describe('技能规模那个模板变量', () => {
  it('给了数就报那个数', () => {
    expect(skillPromptVars(16)[SKILL_ROSTER_VAR]).toContain('16');
  });

  /**
   * **兜底说的是状态本身，不是编一个数字。**
   *
   * `renderTemplate` 对缺变量是抛错，而调用 `assembleAgentPrompt` 的路径不止组合根
   * 一条。兜底若报成 0，模型读到的是"这台机器上没有技能"，于是它连查都不会去查——
   * 而清单从提示词里撤掉之后，"去不去查"正是这一块唯一还剩的风险。
   */
  it('没报数时兜底非空，且不是一个数字', () => {
    const value = skillPromptVars()[SKILL_ROSTER_VAR] ?? '';

    expect(value).toContain('没有报数');
    expect(/\d/.test(value)).toBe(false);
  });

  it('0 份是一个真实答案，不被兜底顶掉', () => {
    expect(skillPromptVars(0)[SKILL_ROSTER_VAR]).toContain('0');
  });
});
