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
