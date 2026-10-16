/**
 * **白名单写了 `subagent_*` 的专家派得出去，但在默认上限下子运行手里没有它们。**
 *
 * 解析专家时，已注册工具表取自本包三件工具并回之前的那张；`suite.ts` 把这三件补进去，
 * 否则这样的专家一律被当成声明了未注册的工具，`subagent_start` 当场拒绝。补进去之后，
 * 子运行带不带这三件由深度上限决定：`DEFAULT_MAX_SUBAGENT_DEPTH` 为 1 时一律不带，
 * 66 / 67 两节的标志也一律为假。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { ExpertSource, ResolvedExpert } from '@core/expert/types';

import { childAgentConfig } from '@/child';
import { SUBAGENT_ASK_PROMPT_FLAG, SUBAGENT_PROMPT_FLAG } from '@/runtime';
import { SUBAGENT_TOOL_NAMES } from '@/tools';
import { DEFAULT_MAX_SUBAGENT_DEPTH } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep } from './support/loop';
import { wiring } from './support/wiring';

const TASK = '查一下仓库里的依赖关系';

const DISPATCHER_TEXT = JSON.stringify({
  name: 'dispatcher',
  description: '大范围检索，必要时再派人。',
  tools: ['Read', ...SUBAGENT_TOOL_NAMES],
  mode: 'read-only',
});

const EXPERTS: ExpertSource = {
  list: async () => ['dispatcher'],
  load: async (name: string) => (name === 'dispatcher' ? DISPATCHER_TEXT : null),
};

const DISPATCHER: ResolvedExpert = {
  name: 'dispatcher',
  description: '大范围检索，必要时再派人。',
  mode: 'read-only',
  tier: 'balanced',
  toolNames: ['Read', ...SUBAGENT_TOOL_NAMES],
};

const SUBAGENT = { experts: EXPERTS, lifecycleId: 'life-1', newId: () => 'sub-1' };

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('白名单含 subagent_* 的专家', () => {
  it('经 subagent_start 派得出去，子运行的工具表里没有这三件', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c1', name: 'subagent_start', input: { expert: 'dispatcher', task: TASK } },
        ]),
        textStep('好'),
        textStep('好'),
        textStep('好'),
      ],
    });

    await fixture
      .agent(wiring({ subagent: SUBAGENT as never }))
      .start({ input: [{ type: 'user.message', text: '找个人去查' }] });

    const started = (await fixture.records()).find(
      (event) => event.type === 'tool.result' && event.name === 'subagent_start',
    );
    expect(started).toMatchObject({ isError: false });
    const child = fixture.transport.requests.find((request) => {
      const history = JSON.stringify(request.messages);
      return history.includes(TASK) && !history.includes('找个人去查');
    });
    expect(child).toBeDefined();
    const childTools = (child?.tools ?? []).map((tool) => tool.name);
    expect(childTools).toContain('Read');
    expect(childTools.filter((name) => name.startsWith('subagent_'))).toEqual([]);
  });

  it('默认上限下子运行的 66 / 67 节标志都为假', () => {
    expect(DEFAULT_MAX_SUBAGENT_DEPTH).toBe(1);
    const base = {
      modelName: 'topos-test-model',
      ...wiring({ subagent: SUBAGENT as never }),
      promptContext: { flags: { [SUBAGENT_PROMPT_FLAG]: true, [SUBAGENT_ASK_PROMPT_FLAG]: true } },
    } as never;

    const flags = childAgentConfig(base, DISPATCHER).promptContext?.flags;

    expect(flags?.[SUBAGENT_PROMPT_FLAG]).toBe(false);
    expect(flags?.[SUBAGENT_ASK_PROMPT_FLAG]).toBe(false);
  });
});
