import { afterEach, describe, expect, it } from 'vitest';

import { fitHistory, trimHistory } from '@/loop/history';
import { runAgentLoop } from '@/loop/run';
import type { ModelMessage } from '@/session/types';

import { messagesOf } from '../model/support';
import { makeLoopFixture, textStep, userInput, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function rolesOf(messages: readonly ModelMessage[] | undefined): readonly string[] {
  return (messages ?? []).map((message) => message.role);
}

describe('loop/history 裁剪', () => {
  it('已记录的最新工具事务自身超出软预算也不会整批丢掉', () => {
    const events = [
      { type: 'user.message', text: '检查工具结果' },
      { type: 'assistant.message', toolCalls: [{ callId: 'last', name: 'Probe' }] },
      { type: 'tool.result', callId: 'last', name: 'Probe', output: '结果'.repeat(1000) },
    ] as const;
    const messages = messagesOf(events);
    expect(fitHistory(messages, 50)).toEqual(messages);
    const nextTurn = messagesOf([...events, { type: 'user.message', text: '新任务' }]);
    expect(rolesOf(fitHistory(nextTurn, 50))).toEqual(['user', 'user']);
  });

  it('系统提示词永远留着——丢掉它等于换了一个 agent', () => {
    const messages = messagesOf([
      { type: 'system.prompt', text: '你是 Topos。' },
      { type: 'user.message', text: '一' },
      { type: 'assistant.message', text: '二' },
      { type: 'user.message', text: '三' },
      { type: 'assistant.message', text: '四' },
    ]);

    const trimmed = trimHistory(messages);

    expect(rolesOf(trimmed)[0]).toBe('system');
    expect((trimmed ?? []).length).toBeLessThan(messages.length);
  });

  it('裁剪后的第一条绝不是工具结果——那是一条没有对应调用的孤儿', () => {
    const messages = messagesOf([
      { type: 'user.message', text: '一' },
      { type: 'assistant.message', toolCalls: [{ callId: 'c1', name: 'Probe' }] },
      { type: 'tool.result', callId: 'c1', name: 'Probe', output: '结果一' },
      { type: 'assistant.message', toolCalls: [{ callId: 'c2', name: 'Probe' }] },
      { type: 'tool.result', callId: 'c2', name: 'Probe', output: '结果二' },
      { type: 'user.message', text: '继续' },
    ]);

    const trimmed = trimHistory(messages);

    expect(rolesOf(trimmed)[0]).not.toBe('tool');
  });

  it('短到裁不动时返回 undefined，客户端据此立即终止而不是重发同一份历史', () => {
    const tiny = messagesOf([
      { type: 'user.message', text: '一' },
      { type: 'assistant.message', text: '二' },
    ]);

    expect(trimHistory(tiny)).toBeUndefined();
    expect(trimHistory(messagesOf([{ type: 'user.message', text: '就一条' }]))).toBeUndefined();
  });

  it('尾部全是工具结果时同样判为裁不动，不会切出一段孤儿开头', () => {
    const messages = messagesOf([
      { type: 'assistant.message', toolCalls: [{ callId: 'c1', name: 'P' }] },
      { type: 'tool.result', callId: 'c1', name: 'P', output: '一' },
      { type: 'tool.result', callId: 'c1', name: 'P', output: '二' },
      { type: 'tool.result', callId: 'c1', name: 'P', output: '三' },
    ]);

    expect(trimHistory(messages)).toBeUndefined();
  });

  it('上下文超限时循环会真的裁一次再重试，第二次请求的历史确实变短了', async () => {
    fixture = await makeLoopFixture([
      { throws: Object.assign(new Error('prompt is too long for this model'), { status: 400 }) },
      textStep('这次过了'),
    ]);
    // 先写够长的历史，好让裁剪有东西可裁。
    await fixture.log.append([
      { type: 'system.prompt', text: '你是 Topos。' },
      { type: 'user.message', text: '一' },
      { type: 'assistant.message', text: '二' },
      { type: 'user.message', text: '三' },
      { type: 'assistant.message', text: '四' },
    ]);

    const result = await runAgentLoop({
      runId: 'run-trim',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('五'),
    });

    const lengths = fixture.transport.requests.map((request) => request.messages.length);
    expect(result.status).toBe('ok');
    expect(lengths.length).toBe(2);
    expect(lengths[1]).toBeLessThan(lengths[0] ?? 0);
    // 系统提示词还在——裁剪不该把 agent 的身份一起裁掉。
    expect(fixture.transport.requests[1]?.messages[0]?.role).toBe('system');
  });
});
