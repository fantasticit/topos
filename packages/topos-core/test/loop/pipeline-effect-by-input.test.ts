/**
 * 副作用按入参细化：工具对某次调用给出更窄的副作用时，审批按那一档裁决。
 *
 * 判据：标准与严格模式下，细化为 `read` 的调用不出卡、照常执行；同一工具其余调用按声明的
 * `external` 出卡。
 */
import { expect, it } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';
import { createApprovalGate } from '@/security/approval';
import { fakeTool, makeLoopFixture } from '@/../test/loop/support';

it.each(['standard', 'strict'] as const)(
  '%s 模式：细化为只读的调用不出卡，其余调用按声明的副作用出卡',
  async (mode) => {
    const fixture = await makeLoopFixture([]);
    try {
      const asked: (string | undefined)[] = [];
      const gate = createApprovalGate({
        policy: { load: async () => ({ mode, modeSource: 'user-default', rules: [] }) },
        permission: async (request) => {
          asked.push(request.callId);
          return { type: 'permission', decision: 'rejected' };
        },
      });
      const tool = fakeTool({ name: 'Remote' });
      const outcomes = await dispatchToolCalls(
        [
          { callId: 'peek', name: 'Remote', input: { peek: true } },
          { callId: 'act', name: 'Remote', input: { peek: false } },
        ],
        {
          runId: 'run',
          context: fixture.toolContext,
          gate,
          events: fixture.sink,
          tools: [
            {
              ...tool,
              security: {
                effect: 'external',
                effectOf: (input) =>
                  (input as { peek?: unknown }).peek === true ? 'read' : undefined,
              },
            },
          ],
        },
      );

      expect(asked).toEqual(['act']);
      expect(tool.inputs).toEqual([{ peek: true }]);
      expect(outcomes.map((outcome) => outcome.result.ok)).toEqual([true, false]);
    } finally {
      await fixture.cleanup();
    }
  },
);
