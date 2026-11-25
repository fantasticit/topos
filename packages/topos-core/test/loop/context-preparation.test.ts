import { afterEach, expect, it } from 'vitest';
import { AGENT_PREPARE_CONTEXT } from '@/loop/context-preparation';
import { runAgentLoop } from '@/loop/run';
import { makeLoopFixture, textStep, userInput, type LoopFixture } from '@/testing/loop-fixture';
let f: LoopFixture | undefined;
afterEach(async () => f?.cleanup());
it('准备点在本轮输入落盘之后且严格请求封印之前，受管请求超过预算不发往端点', async () => {
  f = await makeLoopFixture([textStep('不应调用')]);
  const target = f;
  let observed = false;
  target.registry.events.use(AGENT_PREPARE_CONTEXT, async (payload) => {
    const records = await target.log.records();
    observed = records.some(
      ({ value }) => value.type === 'user.message' && value.text.length === 20000,
    );
    expect(payload.historyBudget).toBeLessThan(payload.windowTokens);
    return { managed: true };
  });
  const result = await runAgentLoop({
    runId: 'r',
    log: target.log,
    model: target.model,
    modelName: 'fixture',
    bus: target.registry.events,
    contextWindowTokens: 4096,
    input: userInput('x'.repeat(20000)),
  });
  expect(observed).toBe(true);
  expect(result.status).toBe('error');
  expect(target.transport.requests).toHaveLength(0);
  expect(
    (await target.records()).some((e) => e.type === 'user.message' && e.text.length === 20000),
  ).toBe(true);
});
