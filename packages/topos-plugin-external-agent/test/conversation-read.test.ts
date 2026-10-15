import { EXTERNAL_RESULT_EVENT } from '@/session-events.js';
import { expect, it } from 'vitest';
import { readConversation } from '@/conversation-read.js';

it('长消息能从返回偏移继续读取，不存在的消息明确拒绝', () => {
  const text = 'a'.repeat(18000);
  const records = [{ seq: 1, value: { type: 'user.message' as const, text } }];
  const first = readConversation(records, { id: '1:0' });
  const next = readConversation(records, { id: '1:0', offset: first.messages[0]!.nextOffset! });
  const last = readConversation(records, { id: '1:0', offset: next.messages[0]!.nextOffset! });
  expect(first.messages[0]!.text + next.messages[0]!.text + last.messages[0]!.text).toBe(text);
  expect(last.messages[0]!.nextOffset).toBeUndefined();
  expect(() => readConversation(records, { id: '2:0' })).toThrow();
});

it('一份结果的输入与回复落在分页两侧时，下一页仍能读到回复', () => {
  const records = Array.from({ length: 19 }, (_, i) => ({
    seq: i,
    value: { type: 'user.message' as const, text: 'user' },
  }));
  const combined = [
    ...records,
    {
      seq: 19,
      value: {
        type: 'extension' as const,
        extType: EXTERNAL_RESULT_EVENT,
        payload: { delivery: 'conversation', inputText: 'INPUT', bodyText: 'OUTPUT' },
      },
    },
  ];
  const first = readConversation(combined, {});
  const second = readConversation(combined, { afterId: first.nextId });
  expect(first.messages).toHaveLength(20);
  expect(second.messages.map((message) => message.id)).toEqual(['19:1']);
});
