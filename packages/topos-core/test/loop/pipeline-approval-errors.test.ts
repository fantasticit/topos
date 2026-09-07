import { expect, it } from 'vitest';
import { dispatchToolCalls } from '@/loop/pipeline';
import { createApprovalGate } from '@/security/approval';
import { createApprovalRuleStore } from '@/security/approval-store';
import { createLocalDocStore } from '@/store/local/doc-store';
import { runAgentLoop } from '@/loop/run';
import { fakeTool, makeLoopFixture, textStep, toolStep, userInput } from '@/../test/loop/support';
import path from 'node:path';

it.each(['target', 'policy'] as const)(
  '审批 %s 异常时不执行该工具，兄弟调用仍有终态与结果',
  async (stage) => {
    const fixture = await makeLoopFixture([]);
    try {
      const bad = fakeTool({ name: 'Bad' });
      const good = fakeTool({ name: 'Good' });
      const gate = createApprovalGate({
        policy: {
          load: async () => {
            if (stage === 'policy') {
              throw new TypeError('规则文档损坏');
            }
            return { mode: 'standard', modeSource: 'user-default', rules: [] };
          },
        },
      });
      const outcomes = await dispatchToolCalls(
        [
          { callId: 'bad', name: 'Bad', input: {} },
          { callId: 'good', name: 'Good', input: {} },
        ],
        {
          runId: 'run',
          context: fixture.toolContext,
          gate,
          events: fixture.sink,
          tools: [
            {
              ...bad,
              security: {
                effect: 'read',
                target: () => {
                  if (stage === 'target') {
                    throw new Error('真实路径解析失败');
                  }
                  return undefined;
                },
              },
            },
            { ...good, security: { effect: 'read' } },
          ],
        },
      );
      expect(outcomes.map((outcome) => outcome.callId)).toEqual(['bad', 'good']);
      expect(bad.inputs).toEqual([]);
      expect(outcomes[0]?.status).toBe('rejected');
      expect(outcomes[0]?.result.code).toBe('invalid-input');
      expect(fixture.events.filter((event) => event.type === 'tool.finished')).toHaveLength(2);
      expect(good.inputs).toHaveLength(stage === 'target' ? 1 : 0);
    } finally {
      await fixture.cleanup();
    }
  },
);

it('真实损坏规则文档被折为工具结果，模型可继续且两次调用均持久记账', async () => {
  const fixture = await makeLoopFixture([
    toolStep([
      { callId: 'a', name: 'Probe' },
      { callId: 'b', name: 'Probe' },
    ]),
    textStep('收到失败结果'),
  ]);
  try {
    const docs = createLocalDocStore({ root: path.join(fixture.workspaceRoot, 'security') });
    await docs.write('rules/broken.json', '{"secret":"not-for-model",');
    const store = createApprovalRuleStore(docs);
    const probe = fakeTool({ name: 'Probe' });
    const gate = createApprovalGate({
      policy: {
        load: async () => ({
          mode: 'standard',
          modeSource: 'user-default',
          rules: await store.list(),
        }),
      },
    });
    const result = await runAgentLoop({
      runId: 'r',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [{ ...probe, security: { effect: 'read' } }],
      gate,
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('检查'),
    });
    expect(result.status).toBe('ok');
    expect(probe.inputs).toEqual([]);
    const results = (await fixture.records()).filter((event) => event.type === 'tool.result');
    expect(results.map((event) => event.callId)).toEqual(['a', 'b']);
    expect(results.every((event) => event.code === 'invalid-input')).toBe(true);
    expect(JSON.stringify(fixture.transport.requests)).not.toContain('not-for-model');
  } finally {
    await fixture.cleanup();
  }
});
