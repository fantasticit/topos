/**
 * **接线：清单不在系统提示词里，而模型手上有一条把它拿到的路。**
 *
 * ## 这一条以前是反过来的，为什么改判
 *
 * 它从前断言"清单要出现在模型真正收到的那份系统提示词里"。那条判据本身没错——错的是
 * 它守住的东西的价格：那份清单实测 **2,287 字符**，整份进系统提示词，也就是**每一轮
 * 请求都发**，而绝大多数轮次一份技能都不用。专家那份更大（7,762 字符）。两份加起来
 * 占整份系统提示词的六成以上。
 *
 * 判据因此换成：**系统提示词里只留「不知道就会做错事」的策略，「有什么可用」一律改成
 * 按需检索。**
 *
 * ## 撤掉之后唯一真正的代价，以及这一条为什么必须走到模型那一层
 *
 * 代价是**模型可能压根不去查**。要压住它，只证明「`skillCatalogOf` 能返回清单」是不够的
 * ——那是函数对不对，不是模型够不够得着。这一条因此走完整条链：
 *
 *  1. 模型收到的那份系统提示词里**没有**清单（省下的字节是真的）；
 *  2. 模型发出的工具表里**有** `Skill`，且它的入参声明**不要求** `name`
 *     ——模型据 schema 就知道自己可以空着手问；
 *  3. 模型真的调了一次不带 `name` 的 `Skill`，**下一次请求的历史里**逐字带着那份清单。
 *
 * 第 3 条是这一整刀的验收：清单没有消失，只是从"每轮都发"变成"要了才发"。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  SKILL_CONFIG_KEY,
  SKILL_PROMPT_FLAG,
  skillPromptDir,
  skillPromptVars,
  skillSourceFor,
  skillToolExtension,
} from '@/runtime';
import { SKILL_TOOL_NAME } from '@/tool';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 取模型这一次真正收到的系统消息正文。 */
function systemTextOf(one: AgentFixture, index = 0): string {
  const request = one.transport.requests[index];
  const system = request?.messages.find((message) => message.role === 'system');
  return JSON.stringify(system ?? {});
}

/** 取模型这一次收到的**全部**消息（含上一轮的工具返回）。 */
function historyOf(one: AgentFixture, index: number): string {
  return JSON.stringify(one.transport.requests[index]?.messages ?? []);
}

/** 照组合根该做的四件事装一遍：配置口袋 · 工具贡献 · 提示词目录 · 标志与变量。 */
async function runWithSkills(attempts: Parameters<typeof makeAgentFixture>[0]['attempts']) {
  const one = await makeAgentFixture({ attempts, promptDirs: [skillPromptDir()] });
  const extensions = { [SKILL_CONFIG_KEY]: {} };
  const source = skillSourceFor(one.workspace, { extensions });
  const agent = one.agent({
    extensions,
    toolExtensions: [skillToolExtension()],
    promptContext: {
      flags: { [SKILL_PROMPT_FLAG]: true },
      vars: skillPromptVars((await (source as NonNullable<typeof source>).list()).length),
    },
  });
  await agent.start({ input: [{ type: 'user.message', text: '干点活' }] });
  return one;
}

describe('技能清单不进系统提示词', () => {
  it('清单一个字都不在模型收到的那份系统提示词里', async () => {
    fixture = await runWithSkills([textStep('好')]);
    const text = systemTextOf(fixture);

    // 包自带 `research/SKILL.md` 的 frontmatter 描述里的词。它在清单里，不在提示词里。
    expect(text).not.toContain('模糊问题');
    // 名字本身同理：整份 `- 名字 —— 描述` 的清单都撤了。
    expect(text).not.toContain('reviewing');
  });

  it('技能正文也不进提示词——那会让按名加载这套机制失去意义', async () => {
    fixture = await runWithSkills([textStep('好')]);

    expect(systemTextOf(fixture)).not.toContain('二手来源之间互相印证');
  });

  /**
   * **留下的那句指针要说得出"有多少份"与"用哪个工具查"。**
   *
   * 一个不带数量、不带入口的指针等于没有：模型既不知道值不值得查，也不知道从哪查起。
   */
  it('留下的指针带着数量与入口', async () => {
    fixture = await runWithSkills([textStep('好')]);
    const text = systemTextOf(fixture);

    expect(text).toContain(SKILL_TOOL_NAME);
    // 包自带那批不是空的，因此那句话里一定有一个正整数。
    expect(/[1-9]\d* 份/.test(text)).toBe(true);
  });
});

describe('模型手上有一条把清单拿到的路', () => {
  /**
   * **模型不必先知道任何一个技能名。** 判据落在它发出去的那张工具表上：
   * `Skill` 在表里，而 `name` 不在 `required` 里——空着手调一次就是合法调用。
   */
  it('工具表里的 Skill 不要求 name，模型据 schema 就知道自己能空手问', async () => {
    fixture = await runWithSkills([textStep('好')]);
    const declared = (fixture.transport.requests[0]?.tools ?? []).find(
      (tool) => tool.name === SKILL_TOOL_NAME,
    );

    expect(declared).toBeDefined();
    expect((declared?.schema as { required?: string[] })?.required ?? []).not.toContain('name');
  });

  /**
   * **这一条是整刀的验收**：清单没有消失，只是从"每轮都发"变成"要了才发"。
   *
   * 断言落在**下一次请求的历史**上，而不是工具的返回值上——后者只证明函数对，
   * 前者证明那份清单真的到了模型手里。
   */
  it('模型调一次不带 name 的 Skill，下一次请求的历史里就带着整份清单', async () => {
    fixture = await runWithSkills([
      toolStep([{ callId: 'c1', name: SKILL_TOOL_NAME, input: {} }]),
      textStep('查完了'),
    ]);

    const first = systemTextOf(fixture, 0);
    const second = historyOf(fixture, 1);

    // 第一轮：提示词里没有。
    expect(first).not.toContain('模糊问题');
    // 第二轮：模型自己问出来了，名字与适用时机都在它手上。
    expect(second).toContain('research');
    expect(second).toContain('模糊问题');
  });
});
