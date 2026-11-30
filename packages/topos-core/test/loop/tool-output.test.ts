import { afterEach, describe, expect, it } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';
import { runAgentLoop } from '@/loop/run';
import {
  fakeTool,
  makeLoopFixture,
  toolStep,
  textStep,
  userInput,
  type LoopFixture,
} from '@/testing/loop-fixture';

let fixture: LoopFixture | undefined;
afterEach(async () => fixture?.cleanup());

describe('工具批次输出预算', () => {
  it('共享字符额度包含转义后的正文、说明和结果信封，完整原件仍可读取', async () => {
    fixture = await makeLoopFixture([]);
    const calls = Array.from({ length: 6 }, (_, index) => ({
      callId: `call-${index}`,
      name: 'Probe',
    }));
    const full = '汉字\\n"😀'.repeat(2000);
    const outcomes = await dispatchToolCalls(calls, {
      runId: 'batch',
      context: fixture.toolContext,
      contextWindowTokens: 8192,
      tools: [
        fakeTool({
          name: 'Probe',
          reply: { ok: false, code: 'command-failed', exitCode: 7, output: full },
        }),
      ],
    });

    const bodies = outcomes.map(({ callId, result }) => ({
      role: 'tool',
      content: [{ kind: 'tool_result', callId, output: result.output, isError: !result.ok }],
    }));
    const cap = Math.max(128, Math.min(24000, Math.floor(8192 / Math.max(8, 3 * calls.length))));
    expect(bodies.reduce((sum, body) => sum + JSON.stringify(body).length, 0)).toBeLessThanOrEqual(
      cap * calls.length,
    );
    expect(outcomes.map(({ callId }) => callId)).toEqual(calls.map(({ callId }) => callId));
    for (const outcome of outcomes) {
      expect(outcome.result.exitCode).toBe(7);
      expect(outcome.result.ok).toBe(false);
      expect(outcome.result.output).toContain(outcome.result.locator);
      expect(
        new TextDecoder().decode(await fixture.toolContext.blobs.get(outcome.result.locator ?? '')),
      ).toBe(full);
    }
  });
});

describe('工具结果信封超过预算', () => {
  it('记录所有副作用结局后停止，不发送没有完整恢复说明的下一次模型请求', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'tiny', name: 'Probe' }]),
      textStep('不应调用'),
    ]);
    const tool = fakeTool({ name: 'Probe', reply: { ok: true, output: '完整输出'.repeat(2000) } });
    const result = await runAgentLoop({
      runId: 'tiny',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      contextWindowTokens: 512,
      tools: [tool],
      toolContext: fixture.toolContext,
      input: userInput('执行'),
    });
    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_OUTPUT_BUDGET_EXCEEDED');
    expect(fixture.transport.requests).toHaveLength(1);
    expect(tool.inputs).toHaveLength(1);
    const recorded = (await fixture.records()).filter((event) => event.type === 'tool.result');
    expect(recorded.map(({ callId }) => callId)).toEqual(['tiny']);
    expect(recorded[0]?.output).toContain(recorded[0]?.locator);
    expect(
      new TextDecoder().decode(await fixture.toolContext.blobs.get(recorded[0]?.locator ?? '')),
    ).toBe('完整输出'.repeat(2000));
  });
});

describe('取消批次仍保留已经完成的输出', () => {
  it('取消一条在途调用不丢失兄弟调用的原件，也不重新执行', async () => {
    fixture = await makeLoopFixture([]);
    const abort = new AbortController();
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const full = '成功副作用的回执'.repeat(2000);
    const completed = fakeTool({ name: 'Completed', reply: { ok: true, output: full } });
    const calls = [
      { callId: 'one', name: 'Completed' },
      { callId: 'two', name: 'Waiting' },
    ];
    const running = dispatchToolCalls(calls, {
      runId: 'cancel',
      context: fixture.toolContext,
      contextWindowTokens: 8192,
      signal: abort.signal,
      tools: [
        completed,
        {
          name: 'Waiting',
          description: '等待取消',
          inputSchema: { type: 'object', properties: {} },
          async execute(_input, context) {
            await new Promise<void>((resolve) => {
              if (context.signal?.aborted) {
                resolve();
              } else {
                context.signal?.addEventListener('abort', () => resolve(), { once: true });
              }
            });
            return { ok: false, code: 'invalid-input', output: '已取消' };
          },
        },
      ],
      events: (event) => {
        if (event.type === 'tool.finished' && event.callId === 'one') {
          finish();
        }
      },
    });
    await finished;
    abort.abort();
    const outcomes = await running;
    expect(outcomes.map(({ callId, status }) => [callId, status])).toEqual([
      ['one', 'ok'],
      ['two', 'cancelled'],
    ]);
    expect(completed.inputs).toHaveLength(1);
    expect(
      new TextDecoder().decode(
        await fixture.toolContext.blobs.get(outcomes[0]?.result.locator ?? ''),
      ),
    ).toBe(full);
  });
});
