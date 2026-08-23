/**
 * **把技能从组合根摘掉之后，运行仍然是一个明确的可用状态，而不是崩。**
 *
 * 这条守的是 `preview.seam` 那条样板给全仓定下的形状：**能力块不装的结果是降级，
 * 不是错误**。技能这一块比别的块更容易在这里塌，因为它的三层来源缺省要从 `run`
 * 上的工作区推——一处没先问"我这次装了没有"，就会拿着 `undefined` 去拼
 * `<ws>/skills`，把一次本来该好好跑完的运行掀翻在装配那一刻。
 *
 * 四条断言各守降级的一面：**跑得完**（不是抛异常）、**工具表干净**（模型看不见一个
 * 调不通的 `Skill`）、**提示词里没有那一节**（不教模型用一个它没有的工具）、
 * **专家仍然起得来**（内置的八个把 `Skill` 写在 `optionalTools` 里，正是为了这一刻）。
 *
 * 最后那一条是本次外置真正的风险所在：`resolveExpertConfig` 对未注册的工具名是
 * **抛错**，于是"没装技能插件"这件事一度会让每一个内置专家整体起不来——一次有意的
 * 降级变成一次硬失败，而屏幕上那句话还指着一个与真实原因无关的东西。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { parseExpertConfig, resolveExpertConfig } from '@core/expert/index';

import { SKILL_TOOL_NAME } from '@/tool';
import { SKILL_PROMPT_FLAG, skillPromptDir, skillPromptFlags } from '@/runtime';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, userInput } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('组合根没装技能时的降级', () => {
  it('运行照常跑完，工具表里没有 Skill', async () => {
    // **一个字都不配**：这就是"没装本插件"的那台机器。
    fixture = await makeAgentFixture({ attempts: [textStep('干完了。')] });

    const agent = fixture.agent();
    const result = await agent.start({ input: userInput('干点活') });

    expect(result.status).toBe('ok');
    expect(agent.tools.map((tool) => tool.name)).not.toContain(SKILL_TOOL_NAME);
  });

  /**
   * **目录挂上了但标志为假**，也就是宿主"装了包、没开这块"的那台机器。
   *
   * 这是两种降级里更难的一种：目录在装配面里，那一节的 `when` 会被真的求值。
   * 标志漏声明的话这里抛 `UNKNOWN_FLAG`，整份提示词装不出来——**响的**；
   * 声明成假则整节消失，而这正是要断的。
   */
  it('目录挂着而标志为假时，提示词装得出来，且技能那一节一个字都不在', async () => {
    fixture = await makeAgentFixture({
      attempts: [textStep('好')],
      promptDirs: [skillPromptDir()],
    });

    const agent = fixture.agent({ promptContext: { flags: { [SKILL_PROMPT_FLAG]: false } } });
    const result = await agent.start({ input: userInput('干点活') });

    const request = fixture.transport.requests[0];
    const system = JSON.stringify(request?.messages.find((message) => message.role === 'system'));
    expect(result.status).toBe('ok');
    expect(system).not.toContain(SKILL_TOOL_NAME);
  });

  it('提示词标志跟着一起为假——不许教模型用一个它没有的工具', () => {
    expect(skillPromptFlags({})[SKILL_PROMPT_FLAG]).toBe(false);
  });

  /**
   * **没装技能插件的机器上，内置专家仍然起得来。**
   *
   * 判据落在 core 真的发出去的那份资产上（不是本文件现造一个），因为塌下去的
   * 恰恰是那八份：它们每一份都点名了 `Skill`。
   */
  it('内置专家在一个没有 Skill 的工具面上仍然解析得出来', async () => {
    const { createBuiltinExperts } = await import('@core/composition/index');
    const experts = createBuiltinExperts();
    const withoutSkill = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'];

    const names = await experts.list();
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const config = parseExpertConfig((await experts.load(name)) as string, name);
      const resolved = resolveExpertConfig(config, withoutSkill);

      expect({ name, has: resolved.toolNames.includes(SKILL_TOOL_NAME) }).toEqual({
        name,
        has: false,
      });
    }
  });
});
