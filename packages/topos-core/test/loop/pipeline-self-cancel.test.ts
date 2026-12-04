/**
 * **工具自报「已取消」**：结果失败且带 `cancelled`，信号未中止，结局仍记 `cancelled`。
 *
 * 语义与用户在审批卡上点「取消审批」相同：这一次调用没有完成，正文照常交还模型，这一轮继续；
 * 不做失败分类，因此不进失败预算。成功结果带这个字段仍是成功——字段只在 `ok === false` 时有意义。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';
import { runAgentLoop } from '@/loop/run';
import type { AgentEvent } from '@/protocol/events';

import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const TOOL = '示例工具甲';

/** 失败码刻意选「计入失败预算」的那一类：一旦被分类，预算为 1 的运行当场终止。 */
const SELF_CANCELLED = {
  ok: false,
  code: 'command-failed',
  output: '示例工具甲：这一次没有完成',
  cancelled: true,
} as const;

describe('loop/pipeline 工具自报取消', () => {
  it('结果失败并自报取消、信号未中止：结局是取消，不做失败分类，结束事件的状态也是取消', async () => {
    fixture = await makeLoopFixture([]);
    const tool = fakeTool({ name: TOOL, reply: SELF_CANCELLED });
    const events: AgentEvent[] = [];
    const controller = new AbortController();

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: TOOL }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
      signal: controller.signal,
      events: (event) => events.push(event),
    });

    expect(controller.signal.aborted).toBe(false);
    expect(tool.inputs).toHaveLength(1);
    expect(outcomes[0]?.status).toBe('cancelled');
    expect(outcomes[0]?.failure).toBeUndefined();
    // 正文照常交还模型。
    expect(outcomes[0]?.result.output).toBe(SELF_CANCELLED.output);
    const finished = events.filter((event) => event.type === 'tool.finished');
    expect(finished.map((event) => event.status)).toEqual(['cancelled']);
  });

  it('成功结果带这个字段仍是成功', async () => {
    fixture = await makeLoopFixture([]);
    const tool = fakeTool({ name: TOOL, reply: { ok: true, output: '完成', cancelled: true } });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: TOOL }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
    });

    expect(outcomes[0]?.status).toBe('ok');
  });

  it('不带这个字段的同一个失败照常分类：区分力来自字段本身', async () => {
    fixture = await makeLoopFixture([]);
    const plain = { ok: false, code: SELF_CANCELLED.code, output: SELF_CANCELLED.output } as const;
    const tool = fakeTool({ name: TOOL, reply: plain });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: TOOL }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
    });

    expect(outcomes[0]?.status).toBe('error');
    expect(outcomes[0]?.failure).toBe('ran-and-failed');
  });
});

describe('loop/run 工具自报取消之后这一轮继续', () => {
  it('预算为 1 时连续两次自报取消也不终止，运行走到下一步并正常收尾', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: TOOL, input: { n: 1 } }]),
      toolStep([{ callId: 'c2', name: TOOL, input: { n: 2 } }]),
      textStep('好'),
    ]);
    const tool = fakeTool({ name: TOOL, reply: SELF_CANCELLED });

    const result = await runAgentLoop({
      runId: 'run-self-cancel',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 10,
      maxToolFailures: 1,
      input: userInput('开始'),
    });

    expect(result.status).toBe('ok');
    expect(tool.inputs).toEqual([{ n: 1 }, { n: 2 }]);
    expect(fixture.transport.requests).toHaveLength(3);
    const statuses = fixture.events.flatMap((event) =>
      event.type === 'tool.finished' ? [event.status] : [],
    );
    expect(statuses).toEqual(['cancelled', 'cancelled']);
  });
});
