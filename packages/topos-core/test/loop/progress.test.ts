/**
 * 工具执行进度（协议增补二）。
 *
 * 增补之前，一条跑几分钟的命令在界面上是**一整段纯静默**——而那恰恰是最需要反馈的
 * 场合。这里钉住四条性质：
 *
 *  1. 进度经**上下文上的上报通道**发出，而不是让每个工具自己去认识事件面；
 *  2. 通道**按调用绑定**：并行工具各报各的，界面按调用标识归位，不会织成乱码；
 *  3. 进度**不参与成败判定**：同样的进度，结局只由 `tool.finished` 决定；
 *  4. 通道在这次调用结束后**关闭**：工具偷偷留住引用事后再报，报不出去。
 *
 * 第 4 条不是洁癖：进度落在 `tool.finished` 之后，界面就得给一行已经冻结的内容
 * 再追加输出——那正是"冻结"这条纪律要防的事。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';
import type { AgentEvent } from '@/protocol/events';
import type { ToolCallRecord } from '@/session/types';
import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@/tools/types';

import { makeLoopFixture, textStep, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const ANY_SCHEMA: ToolInputSchema = { type: 'object', properties: {} };

interface Harness {
  readonly events: AgentEvent[];
  readonly types: string[];
  readonly progress: { readonly callId: string; readonly text: string }[];
}

function progressOf(events: readonly AgentEvent[]): Harness['progress'] {
  return events.flatMap((event) =>
    event.type === 'tool.progress' ? [{ callId: event.callId, text: event.text }] : [],
  );
}

async function dispatch(
  calls: readonly ToolCallRecord[],
  tools: readonly Tool[],
): Promise<Harness> {
  const current = await makeLoopFixture([textStep('未使用')]);
  fixture = current;
  const events: AgentEvent[] = [];
  await dispatchToolCalls(calls, {
    runId: 'run-progress',
    tools,
    context: current.toolContext,
    events: (event) => events.push(event),
  });
  return { events, types: events.map((event) => event.type), progress: progressOf(events) };
}

/** 一个边跑边报的工具：`reply` 决定它最终成不成。 */
function reportingTool(
  name: string,
  lines: readonly string[],
  reply: ToolResult = { ok: true, output: `${name} 完成` },
): Tool {
  return {
    name,
    description: `会上报进度的 ${name}`,
    inputSchema: ANY_SCHEMA,
    async execute(_input: unknown, context: ToolContext): Promise<ToolResult> {
      for (const one of lines) {
        context.progress?.(one);
      }
      return reply;
    },
  };
}

describe('loop/progress 工具执行进度', () => {
  it('工具经上下文上报的增量，作为进度事件夹在起止之间', async () => {
    const harness = await dispatch(
      [{ callId: 'c-1', name: 'Build' }],
      [reportingTool('Build', ['› 12 passed\n', '› 34 passed\n'])],
    );

    expect(harness.types).toEqual([
      'tool.started',
      'tool.progress',
      'tool.progress',
      'tool.finished',
    ]);
    expect(harness.progress).toEqual([
      { callId: 'c-1', text: '› 12 passed\n' },
      { callId: 'c-1', text: '› 34 passed\n' },
    ]);
  });

  it('瞬时工具一条都不发——发不发由工具自己决定，协议不强制', async () => {
    const harness = await dispatch(
      [{ callId: 'c-1', name: 'Quick' }],
      [
        {
          name: 'Quick',
          description: '瞬时工具',
          inputSchema: ANY_SCHEMA,
          execute: async (): Promise<ToolResult> => ({ ok: true, output: '一瞬间' }),
        },
      ],
    );

    expect(harness.types).toEqual(['tool.started', 'tool.finished']);
  });

  it('空增量不发：一条什么都没说的进度只是噪声', async () => {
    const harness = await dispatch(
      [{ callId: 'c-1', name: 'Build' }],
      [reportingTool('Build', ['', '有内容', ''])],
    );

    expect(harness.progress).toEqual([{ callId: 'c-1', text: '有内容' }]);
  });

  it('进度不参与成败判定：同样两条进度，结局只由结束事件决定', async () => {
    const lines = ['编译中…', '仍在编译…'];
    const ok = await dispatch([{ callId: 'c-1', name: 'Build' }], [reportingTool('Build', lines)]);
    const bad = await dispatch(
      [{ callId: 'c-1', name: 'Build' }],
      [reportingTool('Build', lines, { ok: false, code: 'command-failed', output: '炸了' })],
    );

    expect([ok.progress.length, bad.progress.length]).toEqual([2, 2]);
    expect(
      [ok, bad].map((one) => one.events.find((event) => event.type === 'tool.finished')),
    ).toEqual([
      expect.objectContaining({ type: 'tool.finished', callId: 'c-1', status: 'ok' }),
      expect.objectContaining({ type: 'tool.finished', callId: 'c-1', status: 'error' }),
    ]);
  });

  it('并行的两个调用各报各的：每条进度都带自己的调用标识', async () => {
    const harness = await dispatch(
      [
        { callId: 'c-1', name: 'A' },
        { callId: 'c-2', name: 'B' },
      ],
      [reportingTool('A', ['a1', 'a2']), reportingTool('B', ['b1'])],
    );

    expect([...harness.progress].sort((left, right) => (left.text < right.text ? -1 : 1))).toEqual([
      { callId: 'c-1', text: 'a1' },
      { callId: 'c-1', text: 'a2' },
      { callId: 'c-2', text: 'b1' },
    ]);
  });

  it('通道在本次调用结束后关闭：工具留住引用事后再报也报不出去', async () => {
    let leaked: ((text: string) => void) | undefined;
    const harness = await dispatch(
      [{ callId: 'c-1', name: 'Leaky' }],
      [
        {
          name: 'Leaky',
          description: '把上报通道偷偷留下来的工具',
          inputSchema: ANY_SCHEMA,
          async execute(_input: unknown, context: ToolContext): Promise<ToolResult> {
            leaked = context.progress;
            return { ok: true, output: '完成' };
          },
        },
      ],
    );

    expect(leaked).toBeTypeOf('function');
    leaked?.('迟到的输出');

    expect(harness.types).toEqual(['tool.started', 'tool.finished']);
    expect(progressOf(harness.events)).toEqual([]);
  });

  it('宿主的事件出口抛错不该把一条本来跑得好好的命令带下水', async () => {
    const current = await makeLoopFixture([textStep('未使用')]);
    fixture = current;
    const outcomes = await dispatchToolCalls([{ callId: 'c-1', name: 'Build' }], {
      runId: 'run-progress',
      tools: [reportingTool('Build', ['一行输出'])],
      context: current.toolContext,
      events: (event) => {
        if (event.type === 'tool.progress') {
          throw new Error('界面炸了');
        }
      },
    });

    expect(outcomes.map((outcome) => outcome.status)).toEqual(['ok']);
  });
});
