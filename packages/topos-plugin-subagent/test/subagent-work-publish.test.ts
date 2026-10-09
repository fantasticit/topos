/**
 * **子代理账本的写入也要发工作项增量帧。**
 *
 * `work-publish.ts` 的立论是：写工作项的入口不止一个（四个 `work_*` 工具、流程
 * 实例化、**子代理账本**、作业收尾），而 `WorkStore.apply` 是它们唯一的出口，
 * 因此包在那一处就够。
 *
 * 但包只发生在 `createToolSuite` 里。`subagent-suite.ts` 自己
 * `createWorkStoreFor(run)` 拿的是**没包过**的那一份，而子代理账本走的正是它。
 * 后果：用户说「派个 researcher 去查」，账本建了一条工作项，**一帧都不上线**——
 * 界面的任务列表看不到它，要等下一次模型碰巧调 `work_*` 工具，包装层才用陈旧的
 * 基线把它 diff 出来，还会报成一次刚发生的新增。那正是这个文件声称自己修好的 bug。
 *
 * 判据落在**事件出口**上：起一个子代理，父流里必须出现描述它的工作项帧。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createSubagentSuite } from '@/suite';
import type { AgentEvent } from '@core/protocol/events';
import { WORK_DELTA_EVENT } from '@topos/plugin-work';
import type { ModelStreamChunk, ModelTransport } from '@core/model/types';
import type { SubagentSpec } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { settledCardsOf } from './support/cards';

const isWorkDelta = (event: AgentEvent): boolean =>
  event.type === '$unknown' && event.unknownType === WORK_DELTA_EVENT;

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const SPEC: SubagentSpec = {
  id: 'sub-1',
  expert: 'scout',
  task: '去看看配置里超时是多少',
};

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

const EXPERTS = {
  load: async (name: string) =>
    name === 'scout'
      ? JSON.stringify({
          name: 'scout',
          description: '只读调研',
          tools: ['Read', 'Glob', 'Grep'],
          tier: 'fast',
          mode: 'read-only',
        })
      : null,
  list: async () => ['scout'],
};

async function startOne(): Promise<readonly AgentEvent[]> {
  fixture = await makeAgentFixture({ attempts: [] });
  const seen: AgentEvent[] = [];
  const suite = createSubagentSuite(
    fixture.run,
    {
      modelName: 'test-model',
      deploymentMode: 'workspace-write' as const,
      requiredEnforcement: 'full' as const,
      transport: quiet(),
      systemPrompt: false as const,
      events: ((event: AgentEvent) => seen.push(event)) as never,
    } as never,
    { experts: EXPERTS, lifecycleId: 'life-1', newId: () => 'sub-1' },
    ['Read', 'Glob', 'Grep'],
  );
  await suite.registry.start(SPEC);
  await waitFor('子代理报告', () => settledCardsOf(seen).length > 0);
  return seen;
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

describe('派一个子代理出去', () => {
  it('工作项上得了线——任务列表看得见它在跑', async () => {
    const seen = await startOne();

    // 基线帧或增量帧都算：这条要的是
    // "账本的写入有没有一条能到界面"，不是它走的哪一种形状。
    const published = seen.filter(isWorkDelta);
    expect(published.length).toBeGreaterThan(0);
  });

  it('那条工作项说得出是哪个子代理——空壳帧不算上线', async () => {
    const seen = await startOne();

    const payloads = JSON.stringify(seen.filter(isWorkDelta));
    expect(payloads).toContain('sub-1');
  });
});
