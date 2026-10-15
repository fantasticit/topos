import { expect, it } from 'vitest';
import { buildContextPacket } from '@/context-packet.js';
import { conversationContextInstruction } from '@/conversation-context.js';

it('仅在确认恢复同代会话时省略已投递消息，未知会话重新携带原文', () => {
  const records = [
    { seq: 1, value: { type: 'user.message' as const, text: 'FIRST' } },
    { seq: 2, value: { type: 'assistant.message' as const, text: 'SECOND' } },
  ];
  const first = buildContextPacket(records, 'TASK', undefined, 'fresh');
  const state = { generation: 1, delivered: first.completeIds, throughSeq: 2 };
  const resumed = buildContextPacket(records, 'NEXT', state, 'resumed');
  expect(resumed.messageIds).toEqual([]);
  const unknown = buildContextPacket(records, 'NEXT', state, 'unknown');
  expect(unknown.completeIds).toEqual(first.completeIds);
  expect(unknown.generation).toBe(2);
});

it('截断消息不进入完整投递集合，连续游标停在缺口之前', () => {
  const records = [
    { seq: 1, value: { type: 'user.message' as const, text: 'x'.repeat(9000) } },
    { seq: 2, value: { type: 'assistant.message' as const, text: 'OK' } },
  ];
  const packet = buildContextPacket(records, 'NEXT', undefined, 'fresh');
  expect(packet.completeIds).toEqual(['2:0']);
  expect(packet.truncatedIds).toEqual(['1:0']);
  expect(packet.throughSeq).toBe(0);
});

it('前言随 mode 而定：重建与增量各说自己的话，不让外部 Agent 猜历史是否重叠', () => {
  const records = [
    { seq: 1, value: { type: 'user.message' as const, text: 'FIRST' } },
    { seq: 2, value: { type: 'assistant.message' as const, text: 'SECOND' } },
  ];
  const rebuilt = buildContextPacket(records, 'TASK', undefined, 'fresh');
  const state = { generation: 1, delivered: ['1:0'], throughSeq: 1 };
  const incremental = buildContextPacket(records, 'NEXT', state, 'resumed');

  expect([rebuilt.mode, incremental.mode]).toEqual(['rebuild', 'incremental']);
  expect(rebuilt.prompt.startsWith(conversationContextInstruction('rebuild'))).toBe(true);
  expect(incremental.prompt.startsWith(conversationContextInstruction('incremental'))).toBe(true);
  expect(conversationContextInstruction('rebuild')).not.toBe(
    conversationContextInstruction('incremental'),
  );
});
