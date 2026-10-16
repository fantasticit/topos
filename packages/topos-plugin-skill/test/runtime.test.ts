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
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { PLUGIN_CATALOG_CHANGE_CONFIG_KEY } from '@topos/plugin-node-api';

import { SKILL_TOOL_NAME } from '@/tool';
import { SKILL_INSTALL_CHOICES } from '@/install-tool';
import type { SkillSource } from '@/ports';
import {
  SKILL_ROSTER_VAR,
  SKILL_CONFIG_KEY,
  SKILL_PROMPT_FLAG,
  skillConfigOf,
  skillInstallToolExtension,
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
  it('插件贡献本身就是启用事实，不要求宿主再塞一个插件专用配置键', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    expect(skillConfigOf({})).toBeUndefined();
    expect(contributedNames(fixture)).toEqual([SKILL_TOOL_NAME]);
  });

  it('给了那个键 → 工具装上，标志同时为真', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const extensions = { [SKILL_CONFIG_KEY]: {} };

    expect(contributedNames(fixture, extensions)).toEqual([SKILL_TOOL_NAME]);
    expect(skillPromptFlags({ extensions })[SKILL_PROMPT_FLAG]).toBe(true);
  });

  it('无关配置口袋不会关掉已激活插件的工具贡献', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    for (const extensions of [{}, { [SKILL_CONFIG_KEY]: {} }, { 别的插件: {} }]) {
      expect(contributedNames(fixture, extensions)).toContain(SKILL_TOOL_NAME);
    }
  });
});

describe('技能安装贡献', () => {
  it('有通用提问通道才贡献安装工具，落点由运行上下文推导', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const extension = skillInstallToolExtension();
    const base = {
      run: fixture.run,
      config: { deploymentMode: 'workspace-write', requiredEnforcement: 'full' },
      knownToolNames: () => [],
      expertToolNames: () => undefined,
    } satisfies Parameters<typeof extension>[0];

    expect(extension(base)).toEqual([]);
    expect(
      extension({
        ...base,
        config: { ...base.config, ask: async () => ({ outcome: 'cancelled' }) },
      }).map((tool) => tool.name),
    ).toEqual(['skill_install']);
  });

  it('安装成功后经通用平台资源发布目录变更', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const source = path.join(fixture.home, 'source', 'review');
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: review\n---\n\n正文\n');
    const changes: string[] = [];
    const tools = skillInstallToolExtension()({
      run: fixture.run,
      config: {
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        ask: async () => ({ outcome: 'answered', choiceId: SKILL_INSTALL_CHOICES.yes }),
        extensions: {
          [PLUGIN_CATALOG_CHANGE_CONFIG_KEY]: { emit: (topic: string) => changes.push(topic) },
        },
      },
      knownToolNames: () => [],
      expertToolNames: () => undefined,
    });

    const result = await tools[0]?.execute({ source }, {
      policy: { mode: 'workspace-write', workspaceRoot: fixture.workspaceRoot },
    } as never);

    expect(result?.ok).toBe(true);
    expect(changes).toEqual(['user-skills']);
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

    expect(await source?.list()).toContain('humanizer');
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

describe('技能名称那个模板变量', () => {
  it('给了名称就逐个暴露，模型不必先猜到要查清单', () => {
    const value = skillPromptVars(['diagnosis', 'research'])[SKILL_ROSTER_VAR] ?? '';

    expect(value).toContain('diagnosis');
    expect(value).toContain('research');
  });

  /**
   * **兜底说的是状态本身，不是编一个数字。**
   *
   * `renderTemplate` 对缺变量是抛错，而调用 `assembleAgentPrompt` 的路径不止组合根
   * 一条。兜底若报成 0，模型读到的是"这台机器上没有技能"，于是它连查都不会去查——
   * 而名称从提示词里漏掉之后，"知不知道有哪一份可直接加载"正是这一块唯一还剩的风险。
   */
  it('没给名称时兜底非空，且不伪装成空清单', () => {
    const value = skillPromptVars()[SKILL_ROSTER_VAR] ?? '';

    // 说得出下一步（不给 name 调 Skill），且不出现任何数字。
    expect(value).toContain(SKILL_TOOL_NAME);
    expect(/\d/.test(value)).toBe(false);
  });

  it('空数组是一个真实答案，不被未知状态顶掉', () => {
    const value = skillPromptVars([])[SKILL_ROSTER_VAR] ?? '';

    expect(value).toContain('当前没有已登记的技能');
    expect(value).not.toContain('没有提供');
  });

  it('常驻提示只放前 24 个名称，其余的仍可通过完整清单发现', () => {
    const names = Array.from({ length: 25 }, (_, index) => `skill-${String(index)}`);
    const value = skillPromptVars(names)[SKILL_ROSTER_VAR] ?? '';

    expect(value).toContain('skill-0');
    expect(value).toContain('skill-23');
    expect(value).not.toContain('skill-24');
    expect(value).toContain('另有 1 份');
  });

  it('被召唤专家的命名空间技能优先占名称索引，不被普通技能截掉', () => {
    const regular = Array.from({ length: 24 }, (_, index) => `skill-${String(index)}`);
    const summoned = ['ui-designer/impeccable', 'ui-designer/frontend-dev'];
    const value = skillPromptVars([...regular, ...summoned])[SKILL_ROSTER_VAR] ?? '';

    expect(value).toContain('ui-designer/impeccable');
    expect(value).toContain('ui-designer/frontend-dev');
    expect(value).toContain('skill-0');
    expect(value).toContain('skill-21');
    expect(value).not.toContain('skill-22');
    expect(value).not.toContain('skill-23');
    expect(value).toContain('另有 2 份');
  });
});
