/**
 * **被派出去的专家用的是它自己的人格，不是宿主的。**
 *
 * ## 这条守的缺口
 *
 * `topos-expert-market` 的 tasks.md 已知口子 ⑧ 原话：「`plugin-subagent` 的
 * `childAgentConfig` 不接 `expert.definition`，一个成员被派出去时用的仍是宿主的
 * persona，而不是它自己 md 里的正文。」
 *
 * 于是那一整条链——`agents/<name>.md` 的正文 → `parseAgentDefinition` →
 * `personaOverrideOf` → 提示词层那份可覆盖白名单——**从头到尾零产线调用者**。机制、
 * 判据、闸门全立住了，供给方没接。
 *
 * ## 判据落在模型真的收到的那一层
 *
 * 不是"配置字段填上了"，而是**那次运行落盘的 `system.prompt` 里有没有那段正文**。
 * 只断言配置的话，`overridesOf` 忘了合并、白名单拒了这个 id、覆盖节被 `when` 判掉，
 * 三种断法一种都不会红。
 *
 * 「换掉的是那一节而不是追加一节」由 core 的 `applySectionOverrides` 守着
 * （`test/prompt/override.test.ts`），这里不重复判；本文件只钉**接线**。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { parseAgentDefinition } from '@topos/core';

import { childAgentConfig } from '@/child';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, userInput } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const EXPERT = {
  name: 'requirement-analyst',
  description: '写 PRD',
  toolNames: ['Read', 'Glob', 'Grep'],
  tier: 'fast',
  mode: 'read-only',
} as const;

/** 一份真的 `agents/<name>.md`：正文就是这个 agent 的系统提示词。 */
const DEFINITION = parseAgentDefinition(
  '/plugins/product-strategy-team/agents/requirement-analyst.md',
  [
    '---',
    'name: requirement-analyst',
    'description: 写 PRD',
    '---',
    '',
    '你是需求分析师。先把要解决的问题写清楚，再谈方案。',
    '',
  ].join('\n'),
);

async function childPromptOf(
  definitions?: ReadonlyMap<string, typeof DEFINITION>,
): Promise<string> {
  const one = await makeAgentFixture({ attempts: [textStep('好')] });
  fixture = one;
  const base = {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    retry: { baseDelayMs: 0, sleep: async () => {} },
  };
  const child = childAgentConfig(
    base as never,
    EXPERT as never,
    definitions === undefined ? {} : { definitions },
  );
  await one.agent(child as never).start({ input: userInput('把需求写清楚') });
  const recorded = (await one.records()).find((event) => event.type === 'system.prompt');
  return recorded?.type === 'system.prompt' ? recorded.text : '';
}

describe('派出去的专家带着自己的正文', () => {
  it('清单点名的那份 agents/*.md 正文，出现在子代理这一次运行的系统提示词里', async () => {
    const prompt = await childPromptOf(new Map([[EXPERT.name, DEFINITION]]));

    expect(prompt).toContain('你是需求分析师。先把要解决的问题写清楚，再谈方案。');
  });

  /*
   * **没有正文表时行为一个字不变。** 这是绝大多数部署的形态（工作区里手写的
   * `<ws>/experts/*.json` 没有正文），而"接了一条新路顺手改了旧路的行为"正是
   * 这类接线最常见的事故。
   */
  it('没给正文表时不凭空造一份人格：提示词里不会多出任何专家正文', async () => {
    const prompt = await childPromptOf();

    expect(prompt).not.toContain('你是需求分析师');
  });

  it('正文表里没有这个名字时同样不覆盖——只按名字取，不拿手边那一份顶上', async () => {
    const prompt = await childPromptOf(new Map([['another-expert', DEFINITION]]));

    expect(prompt).not.toContain('你是需求分析师');
  });
});
