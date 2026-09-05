import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop';
import type { ToolResultEvent } from '@/session/types';

import { makeLoopFixture, textStep, userInput, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('进程中断后的工具事务恢复', () => {
  it('新运行先为没有结果的历史调用落下未知回执，再把新输入发给模型', async () => {
    fixture = await makeLoopFixture([textStep('已检查当前状态，可以继续。')]);
    await fixture.log.append([
      {
        type: 'assistant.message',
        toolCalls: [
          { callId: 'orphan-write', name: 'Write', input: { path: 'result.md' } },
          { callId: 'orphan-send', name: 'external_send', input: { target: 'bound-chat' } },
        ],
      },
    ]);

    const result = await runAgentLoop({
      runId: 'run-after-restart',
      log: fixture.log,
      model: fixture.model,
      modelName: 'topos-test-model',
      toolContext: fixture.toolContext,
      input: userInput('继续'),
      events: fixture.sink,
    });

    expect(result.status).toBe('ok');
    const recovered = (await fixture.records()).filter(
      (event): event is ToolResultEvent => event.type === 'tool.result' && event.isError === true,
    );
    expect(recovered.map((event) => `${event.callId}:${event.name}`)).toEqual([
      'orphan-write:Write',
      'orphan-send:external_send',
    ]);
    expect(recovered.every((event) => event.output.includes('无法确认'))).toBe(true);

    const messages = fixture.transport.requests[0]?.messages ?? [];
    expect(messages.map((message) => message.role)).toEqual(['assistant', 'tool', 'tool', 'user']);
  });

  it('已经落下结果的调用不会被重复补记', async () => {
    fixture = await makeLoopFixture([textStep('继续处理。')]);
    await fixture.log.append([
      {
        type: 'assistant.message',
        toolCalls: [
          { callId: 'settled', name: 'Read', input: { path: 'input.md' } },
          { callId: 'orphan', name: 'Write', input: { path: 'output.md' } },
        ],
      },
      {
        type: 'tool.result',
        callId: 'settled',
        name: 'Read',
        output: '已有结果',
      },
    ]);

    await runAgentLoop({
      runId: 'run-with-partial-results',
      log: fixture.log,
      model: fixture.model,
      modelName: 'topos-test-model',
      toolContext: fixture.toolContext,
      input: userInput('继续'),
      events: fixture.sink,
    });

    const results = (await fixture.records()).filter(
      (event): event is ToolResultEvent => event.type === 'tool.result',
    );
    expect(results.map((event) => event.callId)).toEqual(['settled', 'orphan']);
    expect(results.find((event) => event.callId === 'orphan')?.isError).toBe(true);
  });
});
