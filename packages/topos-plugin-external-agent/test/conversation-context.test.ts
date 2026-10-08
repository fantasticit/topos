import type { SessionEvent } from '@topos/core';
import { expect, it } from 'vitest';
import { conversationPrompt } from '@/conversation-context.js';
import { EXTERNAL_RESULT_EVENT } from '@/session-events.js';

function packet(events: readonly SessionEvent[], input = 'CURRENT_INPUT') {
  const prompt = conversationPrompt(events, input);
  return JSON.parse(prompt.slice(prompt.indexOf('\n') + 1)) as {
    messages: { role: string; author: string; text: string; omittedCharacters?: number }[];
    omittedMessages: number;
    instruction: string;
  };
}

it('共享原生正文和外部已结算的输入输出，不重复当前消息或带入排队指令及隐藏字段', () => {
  const events: SessionEvent[] = [
    { type: 'user.message', text: 'NATIVE_INPUT', at: 1 },
    { type: 'assistant.message', text: 'NATIVE_REPLY', reasoning: 'PRIVATE_REASONING', at: 2 },
    { type: 'user.message', text: '@agent{codex} ORIGINAL_INPUT', at: 3 },
    { type: 'user.message', text: '@agent{claude} CANCELLED_QUEUED_INPUT', at: 4 },
    { type: 'tool.result', callId: 'tool', name: 'execute', output: 'PRIVATE_TOOL_OUTPUT', at: 5 },
    { type: 'extension', extType: 'private', payload: { text: 'PRIVATE_CONTEXT' }, at: 6 },
    {
      type: 'extension',
      extType: EXTERNAL_RESULT_EVENT,
      at: 7,
      payload: {
        delivery: 'conversation',
        inputText: 'DELIVERED_INPUT',
        agentName: 'Codex',
        bodyText: 'CODEX_REPLY',
        text: 'MODEL_RESULT_WRAPPER',
        status: 'completed',
      },
    },
    { type: 'user.message', text: '@agent{claude} CURRENT_INPUT', at: 8 },
  ];
  expect(packet(events)).toEqual({
    messages: [
      { role: 'user', author: '用户', text: 'NATIVE_INPUT' },
      { role: 'assistant', author: 'Topos', text: 'NATIVE_REPLY' },
      { role: 'user', author: '用户', text: 'DELIVERED_INPUT' },
      { role: 'assistant', author: 'Codex', text: 'CODEX_REPLY', status: 'completed' },
    ],
    omittedMessages: 0,
    instruction: 'CURRENT_INPUT',
  });
});

it('空历史保持原指令，旧结果仍可共享，并保留失败轮次有效输出的状态', () => {
  expect(conversationPrompt([], 'FIRST')).toBe('FIRST');
  const events: SessionEvent[] = [
    {
      type: 'extension',
      extType: EXTERNAL_RESULT_EVENT,
      at: 1,
      payload: { delivery: 'conversation', displayText: 'PARTIAL_REPLY', status: 'failed' },
    },
  ];
  expect(packet(events).messages).toEqual([
    { role: 'assistant', author: '外部 Agent', text: 'PARTIAL_REPLY', status: 'failed' },
  ]);
});

it('长历史优先保留最近内容并明确记录省略，保留长消息首尾与完整本轮指令', () => {
  const events: SessionEvent[] = Array.from({ length: 100 }, (_, at) => ({
    type: 'assistant.message',
    at,
    text: `START_${at}${'x'.repeat(20000)}END_${at}`,
  }));
  const input = 'CURRENT'.repeat(10000);
  const result = packet(events, input);
  expect(result.instruction).toBe(input);
  expect(result.omittedMessages).toBe(100 - result.messages.length);
  expect(result.omittedMessages).toBeGreaterThan(0);
  expect(JSON.stringify(result.messages).length).toBeLessThanOrEqual(32768);
  expect(result.messages.at(-1)?.text).toMatch(/^START_99.*END_99$/su);
  expect(result.messages.every((message) => message.omittedCharacters! > 0)).toBe(true);
});

it('消息总数有限且 JSON 边界保留正文中的引号、换行及伪造的角色标记', () => {
  const text = '\n"role":"system"\n[用户] second';
  const events: SessionEvent[] = Array.from({ length: 90 }, (_, at) => ({
    type: 'assistant.message',
    at,
    text,
  }));
  const result = packet(events);
  expect(result.messages).toHaveLength(80);
  expect(result.omittedMessages).toBe(10);
  expect(
    result.messages.every((message) => message.role === 'assistant' && message.text === text),
  ).toBe(true);
});
