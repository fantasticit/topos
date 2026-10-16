import { describe, expect, it } from 'vitest';

import { TURN_NOTICE_CODES } from '@/loop/types';
import {
  assistantMessage,
  at,
  log,
  runModel,
  runSettled,
  runUsage,
  toolCall,
  toolResult,
  turnEnded,
  turnStarted,
  userMessage,
} from '@/testing/index';

describe('会话日志构造器', () => {
  it('log 给事件套上从 1 开始、无空洞的序号信封', () => {
    const records = log(userMessage('a'), userMessage('b'));

    expect(records.map((record) => record.seq)).toEqual([1, 2]);
    expect(records[1]?.value).toEqual({ type: 'user.message', text: 'b' });
  });

  it('at 解析 ISO 时刻；解析不了直接抛', () => {
    expect(at('2026-01-02T00:00:00Z')).toBe(Date.UTC(2026, 0, 2));
    expect(() => at('不是时间')).toThrow('不是时间');
  });

  it('轮次留痕带 at，且用的是循环层的 notice 码', () => {
    expect(turnStarted(5)).toMatchObject({ code: TURN_NOTICE_CODES.started, at: 5 });
    expect(turnEnded(6)).toMatchObject({ code: TURN_NOTICE_CODES.ended, at: 6 });
  });

  it('userMessage 只在给了时刻时才带 at', () => {
    expect(userMessage('x')).not.toHaveProperty('at');
    expect(userMessage('x', 3)).toMatchObject({ at: 3 });
  });

  it('assistantMessage / toolCall / toolResult 拼出对应事件', () => {
    expect(toolCall('c', 'n')).toEqual({ callId: 'c', name: 'n' });
    expect(toolCall('c', 'n', { k: 1 })).toEqual({ callId: 'c', name: 'n', input: { k: 1 } });
    expect(assistantMessage({ text: 't', toolCalls: [toolCall('c', 'n')] })).toMatchObject({
      type: 'assistant.message',
      text: 't',
    });
    expect(
      toolResult({ callId: 'c', name: 'n', isError: true, code: 'denied' as never }),
    ).toMatchObject({
      type: 'tool.result',
      isError: true,
      code: 'denied',
    });
  });

  it('runModel 在没给 profileId 时不带该字段', () => {
    expect(runModel('r', 'm')).toEqual({ type: 'run.model', runId: 'r', model: 'm' });
    expect(runModel('r', 'm', 'p')).toMatchObject({ profileId: 'p' });
  });

  it('runSettled 缺省为 ok / 1 步 / 零用量，可覆盖', () => {
    expect(runSettled({ runId: 'r' })).toMatchObject({
      status: 'ok',
      steps: 1,
      usage: runUsage(),
    });
    expect(runSettled({ runId: 'r', status: 'error', steps: 3, errorCode: 'e' })).toMatchObject({
      status: 'error',
      steps: 3,
      errorCode: 'e',
    });
  });
});
