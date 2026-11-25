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

it.each([false, true])(
  '端点超限后同一控制器至多重试一次，稀疏替换条数不变也可采用（再次失败=%s）',
  async (repeated) => {
    const { ModelError } = await import('@/model/types');
    const { foldHistoricalUsers } = await import('@/session/fold-history');
    const { estimateContextTokens } = await import('@/model/context-tokens');
    const { TOOLS_OUTPUT_POLICY } = await import('@/loop/tool-output');
    const overflow = {
      throws: new ModelError('MODEL_CONTEXT_OVERFLOW', '受控容量拒绝', {
        category: 'context-overflow',
      }),
    };
    f = await makeLoopFixture([
      overflow,
      repeated ? overflow : textStep('已完成'),
      textStep('不应调用第三次'),
    ]);
    const target = f;
    const original = 'x'.repeat(20000);
    await target.log.append([
      { type: 'user.message', text: original },
      { type: 'assistant.message', text: '历史完成' },
    ]);
    let retries = 0;
    target.registry.events.use(TOOLS_OUTPUT_POLICY, async () => ({
      historicalReceipts: true,
      blobs: target.toolContext.blobs,
    }));
    target.registry.events.use(AGENT_PREPARE_CONTEXT, async (payload) => {
      if (payload.retry) {
        retries++;
        await foldHistoricalUsers({
          log: target.log,
          blobs: target.toolContext.blobs,
          budget: payload.historyBudget,
          estimate: (messages) => estimateContextTokens(messages).estimatedTokens,
        });
      }
      return { managed: true };
    });
    const result = await runAgentLoop({
      runId: 'r',
      log: target.log,
      model: target.model,
      modelName: 'fixture',
      bus: target.registry.events,
      contextWindowTokens: 32768,
      input: userInput('继续原任务'),
    });
    expect(result.status).toBe(repeated ? 'error' : 'ok');
    expect(retries).toBe(1);
    expect(target.transport.requests).toHaveLength(2);
    const first = target.transport.requests[0]!.messages;
    const second = target.transport.requests[1]!.messages;
    expect(first).toHaveLength(second.length);
    expect(first[0]?.content).toEqual([{ kind: 'text', text: original }]);
    expect(second[0]?.content).not.toEqual(first[0]?.content);
    expect(second.at(-1)?.content).toEqual([{ kind: 'text', text: '继续原任务' }]);
  },
);

it('输出放大重试扣除现有输入与工具定义，观察报告采用该次实际输出预留', async () => {
  const { AGENT_REQUEST } = await import('@/loop/events');
  const { estimateContextTokens, estimateValueTokens } = await import('@/model/context-tokens');
  const { fakeTool } = await import('@/testing/loop-fixture');
  f = await makeLoopFixture([
    {
      chunks: [
        { type: 'tool_call_start', callId: 'a', name: 'Write' },
        {
          type: 'tool_call_input_delta',
          callId: 'a',
          partialJson: '{"path":"a","content":"未完成',
        },
        { type: 'tool_call_end', callId: 'a' },
        { type: 'stop', reason: 'max_output_tokens' },
        {
          type: 'usage',
          usage: { inputTokens: 10, outputTokens: 1024, cacheReadTokens: 0, cacheWriteTokens: 0 },
        },
      ],
    },
    textStep('完成'),
  ]);
  const target = f;
  const observed: number[] = [];
  target.registry.events.use(AGENT_PREPARE_CONTEXT, async () => ({ managed: true }));
  target.registry.events.use(AGENT_REQUEST, async (payload, next) => {
    observed.push(payload.budget!.outputReserve);
    await next();
  });
  const result = await runAgentLoop({
    runId: 'r',
    log: target.log,
    model: target.model,
    modelName: 'fixture',
    bus: target.registry.events,
    contextWindowTokens: 8192,
    maxOutputTokens: 1024,
    tools: [fakeTool({ name: 'Write' })],
    toolContext: target.toolContext,
    input: userInput('x'.repeat(16000)),
  });
  expect(result.status).toBe('ok');
  expect(target.transport.requests).toHaveLength(2);
  for (const request of target.transport.requests) {
    expect(
      estimateContextTokens(request.messages).estimatedTokens +
        estimateValueTokens(request.tools) +
        (request.maxOutputTokens ?? 0),
    ).toBeLessThanOrEqual(Math.floor(8192 * 0.85));
  }
  expect(observed).toEqual(target.transport.requests.map((request) => request.maxOutputTokens));
});
