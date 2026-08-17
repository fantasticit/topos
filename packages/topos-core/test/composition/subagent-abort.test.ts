/**
 * **叫停要真的停得住，两个窗口都算。**
 *
 * 子代理的 `abort` 有两个此前接不上的地方：
 *
 *  1. **专家还在解析时**。`abort` 要等 `starter()` 返回才有值，而专家配置是从盘上
 *     读的。用户在 `subagent_start` 之后立刻按停止，那一下打在 `undefined` 上——
 *     子代理照常起来跑完，账本还把它记成一次正常完成的执行。
 *  2. **父运行被中止时**。子会话的 `beginRun` 没接父运行的信号，而 `beginRun` 本来
 *     就做单向转发。父运行被中止（用户按停、连接断了、宿主收场）时，在飞的子代理
 *     一路跑完；`DEFAULT_MAX_TURNS` 是 1000，账单不是小数目。
 *
 * 判据落在**它有没有真的停下**（收场形态与信号），不落在"调了没调 abort"。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createChildSessionStarter } from '@/composition/subagent';
import { createSubagentSuite } from '@/composition/subagent-suite';
import type { AgentEvent } from '@/protocol/events';
import type { ModelStreamChunk, ModelTransport } from '@/model/types';
import type { ResolvedExpert } from '@/expert/types';
import type { SubagentSpec } from '@/subagent/types';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const SCOUT: ResolvedExpert = {
  name: 'scout',
  description: '只读调研',
  toolNames: ['Read', 'Glob', 'Grep'],
  promptSections: [],
  tier: 'fast',
  mode: 'read-only',
};

const SPEC: SubagentSpec = {
  id: 'sub-1',
  expert: 'scout',
  mode: 'one-shot',
  task: '去看看配置里超时是多少',
};

/** 记一笔"我被调用过"。判据落在它身上：跑没跑过是二值的事实。 */
function counting(calls: { n: number }): ModelTransport {
  return {
    id: 'counting',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      calls.n += 1;
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'text_delta', text: '结论：30 秒。' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function quiet(): ModelTransport {
  return {
    id: 'quiet',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'text_delta', text: '结论：30 秒。' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function baseConfig() {
  return {
    modelName: 'test-model',
    deploymentMode: 'workspace-write' as const,
    requiredEnforcement: 'full' as const,
    transport: quiet(),
    systemPrompt: false as const,
  };
}

/** 一个**慢**的专家源：解析卡住的那段时间，正是问题一的窗口。 */
function slowExperts(delayMs: number) {
  return {
    load: async (name: string) => {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return name === 'scout'
        ? JSON.stringify({
            name: 'scout',
            description: '只读调研',
            tools: ['Read', 'Glob', 'Grep'],
            tier: 'fast',
            mode: 'read-only',
          })
        : null;
    },
    list: async () => ['scout'],
  };
}

/**
 * 等一个条件成立。
 *
 * **到点要大声失败**，不能悄悄返回：原来那段是 `for (60) { if (…) break; sleep(25) }`，
 * 到点之后照常往下走，于是"事件根本没来"会伪装成"事件来了但内容是空的"——
 * 报出来的是一句关于内容的断言失败，而真正发生的是超时。预算也从 1.5 秒抬到
 * 20 秒：这是**上限**不是期望值，条件一成立立刻返回，慢机器上不该因此变红。
 */
async function waitFor(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 20_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('专家还在解析时按下停止', () => {
  /*
   * **判据是"模型有没有被调用过"，不是账本记成了什么状态。**
   *
   * 一开始我断的是 `subagent.report` 的 status 不为 completed——变异检验当场
   * 证明那条杀不死：`registry.interrupt` 自己就会把账本记成非完成态，无论
   * 这一路的 abort 有没有真的接住。而这个缺陷的实质是**子代理照样跑了一趟**
   * （花了钱、动了工具），那件事只有在模型这一端才看得见。
   */
  it('子代理压根不许起来跑', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const calls = { n: 0 };
    const seen: AgentEvent[] = [];
    const suite = createSubagentSuite(
      fixture.run,
      {
        ...baseConfig(),
        transport: counting(calls),
        events: ((event: AgentEvent) => seen.push(event)) as never,
      } as never,
      { experts: slowExperts(60), lifecycleId: 'life-1', newId: () => 'sub-1' },
      ['Read', 'Glob', 'Grep'],
    );

    await suite.registry.start(SPEC);
    // 解析还没回来就叫停——`abort` 此刻还是 undefined，那正是这条要守的窗口。
    await suite.registry.interrupt('sub-1', 'user', '不用查了');
    await waitFor('子代理报告', () => seen.some((event) => event.type === 'subagent.report'));

    expect(calls.n).toBe(0);
  });

  it('没叫停的时候它确实会跑——上一条不是因为它从来跑不起来', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const calls = { n: 0 };
    const seen: AgentEvent[] = [];
    const suite = createSubagentSuite(
      fixture.run,
      {
        ...baseConfig(),
        transport: counting(calls),
        events: ((event: AgentEvent) => seen.push(event)) as never,
      } as never,
      { experts: slowExperts(1), lifecycleId: 'life-1', newId: () => 'sub-1' },
      ['Read', 'Glob', 'Grep'],
    );

    await suite.registry.start(SPEC);
    await waitFor('子代理报告', () => seen.some((event) => event.type === 'subagent.report'));

    expect(calls.n).toBeGreaterThan(0);
  });
});

describe('父运行被中止', () => {
  it('在飞的子代理跟着停，不许当成正常收场', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const start = createChildSessionStarter(fixture.run, baseConfig() as never);

    const execution = start(SPEC, SCOUT);
    fixture.run.abort('父运行没了');
    const outcome = await execution.done;

    /*
     * 判据落在**这一次执行的收场形态**上：断言父信号 aborted 是同义反复
     * （那正是上一行自己做的），只有子代理这边收到了才说明信号真的转发下去了。
     */
    expect(outcome.reason ?? '').not.toBe('');
  });
});
