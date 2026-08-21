/**
 * **接线：清单要出现在模型真正收到的那份系统提示词里。**
 *
 * 这一条从 core 的 `test/composition/catalog-wiring.test.ts` 整条搬来（那边的技能
 * 那一半），判据一字未改：落在**传输层收到的请求**上，那是模型真正看见的那一份；
 * 断言 `skillCatalogOf` 的返回值只能证明那个函数是对的。
 *
 * ## 这一条防的是什么
 *
 * 在此之前，技能那一节让模型"先看清单里的名字与适用时机"，而**根本没有清单**。
 * 模型唯一能看到技能名的时机是它已经拼错了一个名字之后那条报错。于是包里预制
 * 多少技能都是死的：它不知道有什么，也就永远不会去取。
 *
 * 外置之后这条更要紧了：清单从 core 的闭集变量变成了插件经 `promptContext.vars`
 * 递进去的东西，**中间多了一个宿主**。漏递的现象是那一节照常渲染、清单被兜底句
 * 顶掉——零报错。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { skillCatalogOf } from '@/catalog';
import {
  SKILL_CONFIG_KEY,
  SKILL_PROMPT_FLAG,
  skillPromptDir,
  skillPromptVars,
  skillSourceFor,
  skillToolExtension,
} from '@/runtime';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 取模型这一次真正收到的系统消息正文。 */
function systemTextOf(one: AgentFixture): string {
  const request = one.transport.requests[0];
  const system = request?.messages.find((message) => message.role === 'system');
  return JSON.stringify(system ?? {});
}

/** 照组合根该做的四件事装一遍：配置口袋 · 工具贡献 · 提示词目录 · 标志与变量。 */
async function runWithSkills(): Promise<AgentFixture> {
  const one = await makeAgentFixture({
    attempts: [textStep('好')],
    promptDirs: [skillPromptDir()],
  });
  const extensions = { [SKILL_CONFIG_KEY]: {} };
  const source = skillSourceFor(one.workspace, { extensions });
  const agent = one.agent({
    extensions,
    toolExtensions: [skillToolExtension()],
    promptContext: {
      flags: { [SKILL_PROMPT_FLAG]: true },
      vars: skillPromptVars(await skillCatalogOf(source as NonNullable<typeof source>)),
    },
  });
  await agent.start({ input: [{ type: 'user.message', text: '干点活' }] });
  return one;
}

describe('系统提示词里的技能清单', () => {
  it('列出名字**和**适用时机——只有名字模型只能靠猜', async () => {
    fixture = await runWithSkills();
    const text = systemTextOf(fixture);

    // 包自带的那批（`assets/skills/`）在一个全新工作区里就该看得见。
    expect(text).toContain('research');
    expect(text).toContain('reviewing');
    // 光有名字不够：模型据以判断"该不该取"的是这句描述。
    expect(text).toContain('模糊问题');
  });

  it('技能正文不进提示词——那会让按名加载这套机制失去意义', async () => {
    fixture = await runWithSkills();

    // `research/SKILL.md` 正文里的句子。进了提示词，每个技能都会挤占上下文，
    // 而"匹配了再取"这一步就没有存在的理由了。
    expect(systemTextOf(fixture)).not.toContain('二手来源之间互相印证');
  });

  /**
   * **反向那一半**：不装本插件时，那一节与那份清单一个字都不该在。
   *
   * 少了它，上一条对"提示词里恰好有个 research"也成立（工作区节里出现过别的词），
   * 而这里断的是**这一节整段的存在与否**由装配决定。
   */
  it('没装本插件时清单一个字都不在', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    await fixture.agent().start({ input: [{ type: 'user.message', text: '干点活' }] });

    expect(systemTextOf(fixture)).not.toContain('reviewing');
  });
});
