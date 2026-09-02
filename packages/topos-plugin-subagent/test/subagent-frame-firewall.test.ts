/**
 * **上下文防火墙也是帧流上的防火墙。**
 *
 * 协议次版本 9 的裁决写得一字不含糊（`protocol/version.ts`）：
 *
 * > **中间过程一条都不上线**：子代理的全部意义是上下文防火墙，把它内部的消息与
 * > 工具事件搬进同一条帧流等于在传输层拆墙——帧数随其步数线性膨胀，而并发两个
 * > 子代理时「同一通道至多一个未结束文本段」这条约定当场破掉。
 *
 * 而组合根做的恰恰相反：`createSubagentSuite` 把**父代理那一个事件出口**原样交给
 * 子代理，于是它的 `message.delta` / `tool.*` 全以父会话的身份发出，且不带任何标记
 * （帧头 `runId` 还是父运行的）。界面按"最后一行同类且未定稿"合并增量，父子两股
 * 思考于是逐字拼进同一行——用户看到的是一段读不通的乱码。裁决里那半句
 * 「同一通道至多一个未结束文本段当场破掉」，说的就是它。
 *
 * 反过来，协议**为子代理留的唯一上线面**——那三个 `subagent.*` 事件——一条都没人发
 * （`subagentStartedEvent` 等三个工厂全仓零调用者）。于是父转录里既没有它该有的
 * 东西，又塞满了它不该有的东西。
 *
 * 既有的 `subagent-driver.test.ts` 钉住的是**会话日志**那一面（中间过程落在子代理
 * 自己的日志里）。本文件钉的是**帧流**那一面——两者是两道独立的墙，那一道立着，
 * 不代表这一道也立着；实测就是只立了一道。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createChildSessionStarter } from '@/child';
import { createSubagentSuite } from '@/suite';
import type { AgentEvent } from '@core/protocol/events';
import type { ModelStreamChunk, ModelTransport } from '@core/model/types';
import type { ResolvedExpert } from '@core/expert/types';
import type { SubagentSpec } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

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
  tier: 'fast',
  mode: 'read-only',
};

const SPEC: SubagentSpec = {
  id: 'sub-1',
  expert: 'scout',
  task: '去看看配置里超时是多少',
};

/** 絮絮叨叨说一堆中间过程再给结论。 */
function chatty(): ModelTransport {
  return {
    id: 'chatty',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'text_delta', text: '我先翻了三十个文件' };
      yield { type: 'text_delta', text: '结论：超时是 30 秒。' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function baseConfig(events: (event: AgentEvent) => void) {
  return {
    modelName: 'test-model',
    deploymentMode: 'workspace-write' as const,
    requiredEnforcement: 'full' as const,
    transport: chatty(),
    systemPrompt: false as const,
    events: events as never,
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

describe('子代理的中间过程不上父流', () => {
  it('父代理的事件出口上，一条子代理的消息都没有', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const seen: AgentEvent[] = [];
    const start = createChildSessionStarter(
      fixture.run,
      baseConfig((event) => seen.push(event)),
    );

    const outcome = await start(SPEC, SCOUT).done;

    /*
     * **先证明它真的跑过。**
     *
     * 只断言"父流里没有 X"是一句无法证伪的话：把 `agent.start` 换成直接返回
     * `{status:'ok'}`（子代理一步都不跑），这条照样绿（独立审查实测）。
     * 子代理的结论落在它自己的日志里，`summary` 是它到底说没说过话的证据。
     */
    expect(outcome.summary).toContain('结论');

    const texts = seen
      .filter((event) => event.type === 'message.delta')
      .map((event) => (event as { text?: string }).text ?? '')
      .join('');
    // 拆墙的判据就是这一条：它一旦出现在父流里，界面没有任何办法把两股文字分开。
    expect(texts).toBe('');
  });

  it('工具事件同样不上——帧数随子代理步数线性膨胀正是裁决要防的', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const seen: AgentEvent[] = [];
    const start = createChildSessionStarter(
      fixture.run,
      baseConfig((event) => seen.push(event)),
    );

    const outcome = await start(SPEC, SCOUT).done;

    // 同上：没有正对照的"什么都没发生"证明不了墙立着。
    expect(outcome.summary).toContain('结论');
    expect(seen.filter((event) => event.type.startsWith('tool.'))).toEqual([]);
    expect(seen.filter((event) => event.type.startsWith('run.'))).toEqual([]);
  });
});

describe('该上线的那三个事件', () => {
  async function runOne(): Promise<readonly AgentEvent[]> {
    fixture = await makeAgentFixture({ attempts: [] });
    const seen: AgentEvent[] = [];
    const suite = createSubagentSuite(
      fixture.run,
      baseConfig((event) => seen.push(event)) as never,
      {
        // 专家源直接给一份：本文件测的是帧流，不是专家配置怎么读。
        experts: {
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
        },
        lifecycleId: 'life-1',
        newId: () => 'sub-1',
      },
      ['Read', 'Glob', 'Grep'],
    );
    const running = await suite.registry.start(SPEC);
    void running;
    await waitFor('子代理报告', () => seen.some((event) => event.type === 'subagent.report'));
    return seen;
  }

  it('起来那一帧说得清是谁、在干什么——界面只有这一句可依据', async () => {
    const seen = await runOne();

    const started = seen.find((event) => event.type === 'subagent.started') as
      { id: string; expert: string; task: string; mode: string } | undefined;
    expect(started).toBeDefined();
    expect([started?.id, started?.expert, started?.task]).toEqual([
      'sub-1',
      'scout',
      '去看看配置里超时是多少',
    ]);
    /*
     * **`mode` 恒为 `one-shot`。**
     *
     * 运行时那一侧的形态已经删了，而协议的这个字段留着不动（v1 只增不减，盘上存在
     * 带 `continuable` 的历史帧）。留字段就得有人钉住它的取值：不钉的话，这一格
     * 可以被改成任何一个闭集里的值而整包用例全绿——实测过，`continuable` 一条不红。
     * 而它一旦发出去就是**对界面的一句假话**：可续形态要摆的是「追问」入口，
     * 而今天没有任何东西答得了追问。
     */
    expect(started?.mode).toBe('one-shot');
  });

  it('报告带终态与结论——半成品必须显示得和完成不一样', async () => {
    const seen = await runOne();

    const report = seen.find((event) => event.type === 'subagent.report') as
      { status: string; summary: string } | undefined;
    expect(report?.status).toBe('completed');
    expect(report?.summary).toContain('结论');
  });
});
