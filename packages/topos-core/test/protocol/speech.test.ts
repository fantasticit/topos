import { describe, expect, it } from 'vitest';

import { speechOf } from '@/protocol/speech.js';

describe('带署名的流式正文', () => {
  it('留下认得的格，丢掉未知字段与非法可选格', () => {
    expect(
      speechOf({
        messageId: 'm1',
        text: '你好',
        done: true,
        channel: 'thinking',
        status: 'completed',
        owner: '@forged/owner',
        speaker: { name: '合成发言者', product: 'agent-b', label: '', where: 7 },
      }),
    ).toEqual({
      messageId: 'm1',
      text: '你好',
      done: true,
      channel: 'thinking',
      status: 'completed',
      speaker: { name: '合成发言者', product: 'agent-b' },
    });
  });

  it('缺消息标识、正文或发言者名的整条不认', () => {
    expect(speechOf({ text: 'x', speaker: { name: 'a' } })).toBeUndefined();
    expect(speechOf({ messageId: 'm', speaker: { name: 'a' } })).toBeUndefined();
    expect(speechOf({ messageId: 'm', text: 'x', speaker: { name: ' ' } })).toBeUndefined();
    expect(speechOf({ messageId: 'm', text: '', speaker: { name: 'a' } })).toEqual({
      messageId: 'm',
      text: '',
      speaker: { name: 'a' },
    });
  });
});
