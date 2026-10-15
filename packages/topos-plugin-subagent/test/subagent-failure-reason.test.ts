/**
 * **一次真的失败的子代理，"为什么"必须进得了线上事件。**
 *
 * 现场：一张子代理卡标题是专家名、右上角写着「失败」，**卡片正文一个字都没有**——
 * 屏幕上没有任何东西说得出它为什么失败。三种可能各修一层，修错层的后果是
 * 「改完了还是空的」：原因压根没进事件 / 进了事件但投影时丢了 / 到了行数据但组件不摆。
 *
 * 本文件钉的是**第一层**：收尾那张卡（本插件交出的描述符）上真的摆着原因。它立着，就说明
 * 原因已经在线上——再出现空卡，该查的是渲染那一层。
 *
 * 同时钉住第二件事：**失败时结论是空串**，而空结论不许把任务说明盖掉（迁移前界面就是这么
 * 合并的，现在由本插件在卡上给出）。
 *
 * 第三件事，也是最容易被写成零区分力的一件：**「说得出为什么」不等于「这句话非空」**。
 * 只断非空会被一个写死的 `'失败'` 满足，而屏幕上只写着「失败」正是用户抱怨的那一幕。
 * 判据因此落在**两条不同的失败路径不许给出同一句话**上（`max_turns` 与端点 401）。
 *
 * 失败用 `max_turns` 造：它是确定的、快的，且**不经重试退避**——用抛错的传输层会
 * 走 `model/retry.ts` 那条带退避的路，把一条单测拖成秒级且时红时绿。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createSubagentSuite } from '@/suite';
import type { AgentEvent } from '@core/protocol/events';
import { ModelError, type ModelStreamChunk, type ModelTransport } from '@core/model/types';
import type { SubagentSpec } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { cardsOf, settledCardsOf } from './support/cards';

/** 一条用例里可能起两次（两条失败路径各一次），因此收的是一摞。 */
const fixtures: AgentFixture[] = [];

afterEach(async () => {
  while (fixtures.length > 0) {
    await fixtures.pop()?.cleanup();
  }
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const SPEC: SubagentSpec = {
  id: 'sub-fail-1',
  expert: 'data-analyst',
  task: '把上季度的转化率拆到渠道',
};

/**
 * 一个**只会开工具调用、从不给结论**的模型。
 *
 * 配上 `maxTurns: 1`，子代理必然以 `max_turns` 收场：一次真实的失败，
 * 且它**说不出任何结论**——正是现场那张空卡的形态。
 */
function toolLooping(): ModelTransport {
  return {
    id: 'tool-looping',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'tool_call_start', callId: 'c-1', name: 'Read' };
      yield { type: 'tool_call_input_delta', callId: 'c-1', partialJson: '{"path":"a.txt"}' };
      yield { type: 'tool_call_end', callId: 'c-1' };
      yield { type: 'stop', reason: 'tool_use' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 一个**当场被端点拒掉**的模型（401）。
 *
 * 这是第二条**真的不一样**的失败路径，不是同一条的变体：`max_turns` 是循环自己
 * 数出来的伪成功，这一条是模型调用炸在半路。两条最后都汇到 `registry.ts` 的
 * `settleReason` 那一个 `return`，所以**同一个常量变异能同时打到它们**——
 * 这正是让「两次的原因互不相同」这条断言有区分力的前提。
 *
 * 选 401 而不是 429/5xx 是刻意的：`RETRY_POLICIES` 里 `auth` 的策略是 `none`、
 * `maxRetries` 为 0，**不经退避**。换成可重试的类别，这条单测会被退避拖成秒级。
 */
function refusingEndpoint(): ModelTransport {
  return {
    id: 'refusing-endpoint',
    // eslint-disable-next-line require-yield
    async *stream(): AsyncIterable<ModelStreamChunk> {
      throw new ModelError('MODEL_AUTH_FAILED', '端点拒绝了这次请求：凭据无效', {
        status: 401,
        category: 'auth',
      });
    },
  };
}

function baseConfig(events: (event: AgentEvent) => void, transport: ModelTransport) {
  return {
    modelName: 'test-model',
    deploymentMode: 'workspace-write' as const,
    requiredEnforcement: 'full' as const,
    transport,
    systemPrompt: false as const,
    events: events as never,
  };
}

/** 等一个条件成立。**到点大声失败**——悄悄返回会让"事件没来"伪装成"内容是空的"。 */
async function waitFor(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 20_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function runFailing(
  transport: ModelTransport = toolLooping(),
): Promise<readonly AgentEvent[]> {
  const fixture = await makeAgentFixture({ attempts: [] });
  fixtures.push(fixture);
  const seen: AgentEvent[] = [];
  const suite = createSubagentSuite(
    fixture.run,
    baseConfig((event) => seen.push(event), transport) as never,
    {
      experts: {
        load: async (name: string) =>
          name === 'data-analyst'
            ? JSON.stringify({
                name: 'data-analyst',
                description: '拆数',
                tools: ['Read'],
                tier: 'fast',
                mode: 'read-only',
              })
            : null,
        list: async () => ['data-analyst'],
      },
      lifecycleId: 'life-1',
      newId: () => SPEC.id,
      // 一轮就到顶：模型只会开工具调用，于是这一次必然以 max_turns 收场。
      maxTurns: 1,
    },
    ['Read'],
  );
  await suite.registry.start(SPEC);
  await waitFor('子代理报告', () => settledCardsOf(seen).length > 0);
  return seen;
}

/** 收尾那张卡上的收场原因：折叠区里那段说明块（正文是 markdown，入口是执行记录块）。 */
function reasonOf(seen: readonly AgentEvent[]): string {
  const card = settledCardsOf(seen).at(-1);
  const block = card?.blocks?.find((one) => one.kind === 'text' && one.format === 'callout');
  return block?.kind === 'text' ? block.text : '';
}

describe('失败的子代理：原因在线上那张卡上', () => {
  it('收尾那张卡说得出为什么——那是界面唯一的依据', async () => {
    const seen = await runFailing();
    const card = settledCardsOf(seen).at(-1);

    expect(card?.activity?.status).toBe('failed');
    expect(card?.state).toBe('失败');
    /*
     * 判据是**这句话真的存在且有内容**，不是它长什么样：原因是给人读的一句话，
     * 措辞归运行时（`registry.ts` 的 `settleReason` / `child.ts` 的收场分支）。
     */
    expect(reasonOf(seen).trim().length > 0).toBe(true);
  });

  /**
   * **上一条被一个常量满足，所以必须有这一条。**
   *
   * 实测：把 `registry.ts` 的 `settleReason` 写死成 `'失败'`，上一条**零红**——
   * 「非空」这个判据正是屏幕上只写着「失败」那一幕本身。判据仍然不碰措辞，只问一件事：
   * **两条不同的失败路径不许给出同一句话。**
   */
  it('两条不同的失败路径给的不是同一句话——写死一个"失败"就在这里露馅', async () => {
    const byTurns = await runFailing(toolLooping());
    const byRefusal = await runFailing(refusingEndpoint());

    expect(reasonOf(byTurns).trim().length > 0).toBe(true);
    expect(reasonOf(byRefusal).trim().length > 0).toBe(true);
    expect(reasonOf(byRefusal)).not.toBe(reasonOf(byTurns));
  });

  /**
   * **失败时结论是空的，空结论不许盖掉任务说明。**
   *
   * 今天 `summary` 与 `reason` 是两个通道——「它得出了什么」与「它为什么没得出」。失败时
   * 前者本来就没有内容（账本收尾的真实形态），这时卡片正文与标题栏那一行仍是它领的任务：
   * 那是这一刻唯一还说得出「它在干什么」的字。迁移前界面就是这么合并的，现在由本插件给。
   */
  it('失败时结论为空，收尾那张卡的正文与摘要仍是任务说明', async () => {
    const seen = await runFailing();
    const card = settledCardsOf(seen).at(-1);
    const body = card?.blocks?.find((one) => one.kind === 'text' && one.format === 'markdown');

    expect(card?.summary).toBe(SPEC.task.split('\n')[0]);
    expect(body?.kind === 'text' ? body.text : '').toBe(SPEC.task);
  });

  it('开始与收尾各发一张完整卡，同一个键——界面只做整张替换', async () => {
    const seen = await runFailing();
    const cards = cardsOf(seen);

    expect(cards.map((card) => card.activity?.status)).toEqual(['running', 'failed']);
    expect(new Set(cards.map((card) => card.key))).toEqual(new Set([SPEC.id]));
  });
});
