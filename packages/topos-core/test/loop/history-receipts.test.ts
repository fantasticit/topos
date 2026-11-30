import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';
import { TOOLS_OUTPUT_POLICY } from '@/loop/tool-output';
import { makeLoopFixture, textStep, userInput, type LoopFixture } from '@/testing/loop-fixture';
import type { SessionEvent } from '@/session/types';

let fixture: LoopFixture | undefined;
afterEach(async () => fixture?.cleanup());

function oldHistory(): SessionEvent[] {
  const events: SessionEvent[] = [{ type: 'user.message', text: '原始要求始终保留' }];
  for (let index = 0; index < 4; index += 1) {
    events.push(
      { type: 'assistant.message', toolCalls: [{ callId: `old-${index}`, name: 'read' }] },
      {
        type: 'tool.result',
        callId: `old-${index}`,
        name: 'read',
        output: `body-${index}:${'x'.repeat(12000)}`,
      },
    );
  }
  events.push(
    ...Array.from({ length: 12 }, (_, index): SessionEvent => ({
      type: 'user.message',
      text: `保留现场${index}`,
    })),
  );
  return events;
}

describe('模型循环中的稀疏收据', () => {
  it('新输入落盘后提交收据，真实模型请求保留工具配对并能由严格投影重建', async () => {
    fixture = await makeLoopFixture([textStep('完成')]);
    const f = fixture;
    await f.log.append(oldHistory());
    f.registry.events.use(TOOLS_OUTPUT_POLICY, async () => ({
      historicalReceipts: true,
      blobs: f.toolContext.blobs,
    }));
    const result = await runAgentLoop({
      runId: 'receipts',
      log: f.log,
      model: f.model,
      modelName: 'test-model',
      contextWindowTokens: 8192,
      bus: f.registry.events,
      toolContext: f.toolContext,
      input: userInput('本轮新输入'),
    });
    expect(result.status).toBe('ok');
    const records = await f.log.records();
    const commit = records.find(({ value }) => value.type === 'session.tool-output-receipts');
    const input = records.find(
      ({ value }) => value.type === 'user.message' && value.text === '本轮新输入',
    );
    expect(commit?.seq).toBeGreaterThan(input!.seq);
    const content = f.transport.requests[0]!.messages.flatMap((message) => message.content);
    const results = content.filter((block) => block.kind === 'tool_result');
    expect(results.map((block) => block.callId)).toEqual(['old-0', 'old-1', 'old-2', 'old-3']);
    const uses = content.filter((block) => block.kind === 'tool_use');
    expect(uses.map((block) => block.callId)).toEqual(results.map((block) => block.callId));
    expect(results.some((block) => block.output.includes('body-0:'))).toBe(false);
    expect(JSON.stringify(content)).toContain('原始要求始终保留');
    expect(JSON.stringify(content)).toContain('本轮新输入');
  });

  it('未授权运行沿用既有窗口选择，不自行写入收据', async () => {
    fixture = await makeLoopFixture([textStep('完成')]);
    await fixture.log.append(oldHistory());
    await runAgentLoop({
      runId: 'notify',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      contextWindowTokens: 8192,
      input: userInput('继续'),
    });
    expect(
      (await fixture.records()).some((event) => event.type === 'session.tool-output-receipts'),
    ).toBe(false);
  });
});

describe('收据草案生成期间的新输入', () => {
  it('丢弃过期草案后继续请求，新尾部仍然在场', async () => {
    fixture = await makeLoopFixture([textStep('完成')]);
    const f = fixture;
    await f.log.append(oldHistory());
    let arrived = false;
    const blobs = {
      ...f.toolContext.blobs,
      put: async (content: Uint8Array) => {
        if (!arrived) {
          arrived = true;
          await f.log.append([{ type: 'user.message', text: '保存期间到达的新约束' }]);
        }
        return f.toolContext.blobs.put(content);
      },
    };
    f.registry.events.use(TOOLS_OUTPUT_POLICY, async () => ({ historicalReceipts: true, blobs }));
    const result = await runAgentLoop({
      runId: 'stale',
      log: f.log,
      model: f.model,
      modelName: 'test-model',
      contextWindowTokens: 8192,
      bus: f.registry.events,
      input: userInput('本轮输入'),
    });
    expect(result.status).toBe('ok');
    expect((await f.records()).some((event) => event.type === 'session.tool-output-receipts')).toBe(
      false,
    );
    expect(JSON.stringify(f.transport.requests[0]?.messages)).toContain('保存期间到达的新约束');
  });
});
