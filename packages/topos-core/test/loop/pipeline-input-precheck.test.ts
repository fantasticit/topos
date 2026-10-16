/**
 * 审批之前的入参预检：工具判定这次调用必然失败时，不进审批、不执行，直接以它给的失败收场。
 *
 * 判据：闸门一次都没被问到、工具没执行、结局是那条失败；预检放行的调用照常走审批。
 */
import { expect, it } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';
import type { ApprovalGate } from '@/security/types';
import { toolFailure } from '@/tools/types';
import { fakeTool, makeLoopFixture } from '@/../test/loop/support';

it('预检拒绝的调用不进审批、不执行；预检放行的调用照常审批并执行', async () => {
  const fixture = await makeLoopFixture([]);
  try {
    const asked: string[] = [];
    const gate = {
      authorize: async (subject: { readonly callId: string; readonly input: unknown }) => {
        asked.push(subject.callId);
        return { decision: 'allowed-once', input: subject.input } as never;
      },
    } as unknown as ApprovalGate;
    const tool = fakeTool({ name: 'Remote' });
    const outcomes = await dispatchToolCalls(
      [
        { callId: 'bad', name: 'Remote', input: { target: 'outside' } },
        { callId: 'good', name: 'Remote', input: { target: 'inside' } },
      ],
      {
        runId: 'run',
        context: fixture.toolContext,
        gate,
        events: fixture.sink,
        tools: [
          {
            ...tool,
            security: { effect: 'external' },
            precheck: (input) =>
              (input as { target?: unknown }).target === 'inside'
                ? undefined
                : toolFailure('invalid-input', 'outside'),
          },
        ],
      },
    );

    expect(asked).toEqual(['good']);
    expect(tool.inputs).toEqual([{ target: 'inside' }]);
    expect(outcomes.map((outcome) => [outcome.callId, outcome.result.ok])).toEqual([
      ['bad', false],
      ['good', true],
    ]);
    expect(outcomes[0]?.result.code).toBe('invalid-input');
  } finally {
    await fixture.cleanup();
  }
});

/** 一个只记录被问到哪些调用、一律放行的闸门。 */
function recordingGate(asked: string[]): ApprovalGate {
  return {
    authorize: async (subject: { readonly callId: string; readonly input: unknown }) => {
      asked.push(subject.callId);
      return { decision: 'allowed-once', input: subject.input } as never;
    },
  } as unknown as ApprovalGate;
}

it('预检抛错折成失败结果：该调用有终态，同批兄弟调用的结果仍在', async () => {
  const fixture = await makeLoopFixture([]);
  try {
    const asked: string[] = [];
    const broken = fakeTool({ name: 'Broken' });
    const sibling = fakeTool({ name: 'Sibling' });
    const outcomes = await dispatchToolCalls(
      [
        { callId: 'broken', name: 'Broken', input: {} },
        { callId: 'sibling', name: 'Sibling', input: {} },
      ],
      {
        runId: 'run',
        context: fixture.toolContext,
        gate: recordingGate(asked),
        events: fixture.sink,
        tools: [
          {
            ...broken,
            precheck: () => {
              throw new Error('预检坏了');
            },
          },
          sibling,
        ],
      },
    );

    expect(outcomes.map((outcome) => [outcome.callId, outcome.result.ok])).toEqual([
      ['broken', false],
      ['sibling', true],
    ]);
    expect(outcomes[0]?.result.code).toBe('command-failed');
    expect(broken.inputs).toEqual([]);
    expect(asked).toEqual(['sibling']);
    const finished = fixture.events.filter((event) => event.type === 'tool.finished');
    expect(finished.map((event) => (event as { callId?: string }).callId).sort()).toEqual([
      'broken',
      'sibling',
    ]);
  } finally {
    await fixture.cleanup();
  }
});

it('预检返回成功结果不算拒绝：照常审批并执行', async () => {
  const fixture = await makeLoopFixture([]);
  try {
    const asked: string[] = [];
    const tool = fakeTool({ name: 'Remote' });
    const outcomes = await dispatchToolCalls([{ callId: 'c', name: 'Remote', input: {} }], {
      runId: 'run',
      context: fixture.toolContext,
      gate: recordingGate(asked),
      events: fixture.sink,
      tools: [{ ...tool, precheck: () => ({ ok: true, output: '跳过审批' }) }],
    });

    expect(asked).toEqual(['c']);
    expect(tool.inputs).toEqual([{}]);
    expect(outcomes[0]?.result.ok).toBe(true);
  } finally {
    await fixture.cleanup();
  }
});
