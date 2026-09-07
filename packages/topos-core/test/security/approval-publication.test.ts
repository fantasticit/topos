import { expect, it } from 'vitest';
import { dispatchToolCalls } from '@/loop/pipeline';
import { createApprovalGate } from '@/security/approval';
import { fakeTool, makeLoopFixture } from '@/../test/loop/support';

it.each([false, true])('发布失败不执行，追加更正失败=%s 时仍保留诊断', async (correctionFails) => {
  const fixture = await makeLoopFixture([]);
  try {
    const order: string[] = [];
    const diagnostic: string[] = [];
    const tool = fakeTool({ name: 'Probe' });
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }),
        prepareSelection: async () => ({
          ruleId: 'pending-rule',
          publish: async () => {
            order.push('publish');
            throw new Error('发布失败');
          },
          rollback: async () => {
            order.push('rollback');
          },
        }),
        audit: {
          requested: async () => 'audit',
          resolved: async (outcome) => {
            order.push(outcome.decision);
            if (outcome.decision === 'rejected' && correctionFails) {
              throw new Error('更正写入失败');
            }
          },
          failed: (_phase, error) => {
            diagnostic.push(String(error));
          },
        },
      },
      permission: async (request) => ({
        type: 'permission',
        decision: 'allowed-once',
        candidateId: request.candidates!.find(
          (item) => item.scope === 'workspace' && item.action === 'allow',
        )!.id,
      }),
    });
    const outcomes = await dispatchToolCalls([{ callId: 'c', name: 'Probe', input: {} }], {
      runId: 'r',
      context: fixture.toolContext,
      gate,
      events: fixture.sink,
      tools: [{ ...tool, security: { effect: 'external' } }],
    });
    expect(order).toEqual(['allowed-once', 'publish', 'rollback', 'rejected']);
    expect(outcomes[0]?.status).toBe('rejected');
    expect(tool.inputs).toEqual([]);
    expect(gate.decisions[0]).toMatchObject({ cause: 'persistence-failed', actualScope: 'call' });
    expect(gate.decisions[0]?.matchedRuleId).toBeUndefined();
    expect(diagnostic).toHaveLength(correctionFails ? 2 : 1);
  } finally {
    await fixture.cleanup();
  }
});
