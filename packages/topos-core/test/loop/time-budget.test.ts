import { describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';

import { fakeTool, makeLoopFixture, textStep, toolStep, userInput } from './support';

describe('运行时间预算', () => {
  it('进入预留时间后保留工具结果，并用无工具请求收尾', async () => {
    let time = 0;
    const tool = fakeTool({
      name: 'Check',
      reply: () => {
        time = 9_000;
        return { ok: true, output: '测试通过' };
      },
    });
    const f = await makeLoopFixture([
      toolStep([{ callId: 'check', name: 'Check' }]),
      textStep('完成'),
    ]);
    try {
      const result = await runAgentLoop({
        runId: 'run-budget',
        log: f.log,
        model: f.model,
        modelName: 'test-model',
        input: userInput('完成任务'),
        tools: [tool],
        toolContext: f.toolContext,
        now: () => time,
        budgetMs: 10_000,
      });
      const [first, second] = f.transport.requests;
      expect(first?.tools?.map((one) => one.name)).toEqual(['Check']);
      expect(second?.tools).toBeUndefined();
      expect(second?.messages.some((message) => message.role === 'tool')).toBe(true);
      expect(
        second?.messages.some((message) => message.origin.sourceType === 'topos.time.guidance'),
      ).toBe(true);
      expect(result.status).toBe('ok');
    } finally {
      await f.cleanup();
    }
  });
});
