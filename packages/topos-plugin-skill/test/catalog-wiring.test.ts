/**
 * **接线：有上限的名称索引在系统提示词里，完整清单仍按需取得。**
 *
 * ## 这一条以前是反过来的，为什么改判
 *
 * 它从前断言"清单要出现在模型真正收到的那份系统提示词里"。那条判据本身没错——错的是
 * 它守住的东西的价格：那份清单实测 **2,287 字符**，整份进系统提示词，也就是**每一轮
 * 请求都发**，而绝大多数轮次一份技能都不用。专家那份更大（7,762 字符）。两份加起来
 * 占整份系统提示词的六成以上。
 *
 * 判据因此换成：**系统提示词里只留名称与策略，描述和正文按需检索。**
 *
 * ## 撤掉之后唯一真正的代价，以及这一条为什么必须走到模型那一层
 *
 * 只报数量的代价是**模型可能压根不去查**。要压住它，只证明「`skillCatalogOf` 能返回
 * 清单」是不够的——那是函数对不对，不是模型够不够得着。这一条因此走完整条链：
 *
 *  1. 模型收到的系统提示词里有名称，但**没有描述与正文**（省下的大头仍是真的）；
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
    // 本用例不测命令工具；Windows 装配点未给 shell 时必须显式关闭，不能让 core 猜路径。
    bashTool: false,
    extensions,
    toolExtensions: [skillToolExtension()],
    promptContext: {
      flags: { [SKILL_PROMPT_FLAG]: true },
      vars: skillPromptVars(await (source as NonNullable<typeof source>).list()),
    },
  });
  await agent.start({ input: [{ type: 'user.message', text: '干点活' }] });
  return one;
}

describe('技能提示只常驻名称，不常驻描述与正文', () => {
  it('模型收到候选名称，但收不到完整清单里的描述', async () => {
    fixture = await runWithSkills([textStep('好')]);
    const text = systemTextOf(fixture);

    // 预制 `humanizer/SKILL.md` 的 frontmatter 描述。它在清单里，不在提示词里。
    expect(text).not.toContain('Remove signs of AI-generated writing');
    // 名称本身常驻，模型无需先猜到要查目录。
    expect(text).toContain('humanizer');
  });

  it('技能正文也不进提示词——那会让按名加载这套机制失去意义', async () => {
    fixture = await runWithSkills([textStep('好')]);

    expect(systemTextOf(fixture)).not.toContain('You are a writing editor that identifies');
  });

  /**
   * **留下的索引要说得出"有哪些候选"与"用哪个工具加载"。**
   *
   * 一个不带名称、不带入口的指针等于没有：模型仍得先凭空意识到应该查目录。
   */
  it('留下的索引带着候选名称与入口', async () => {
    fixture = await runWithSkills([textStep('好')]);
    const text = systemTextOf(fixture);

    expect(text).toContain(SKILL_TOOL_NAME);
    expect(text).toContain('humanizer');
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

    // 第一轮：名称在，但适用时机不在。
    expect(first).toContain('humanizer');
    expect(first).not.toContain('Remove signs of AI-generated writing');
    // 第二轮：模型自己问出来了，名字与适用时机都在它手上。
    expect(second).toContain('humanizer');
    expect(second).toContain('Remove signs of AI-generated writing');
  });
});
