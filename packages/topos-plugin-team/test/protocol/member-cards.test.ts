/**
 * 成员卡线上形状的界面侧读取：执行导轨按行防御性读取，认不出的行丢掉、其余照留。
 */
import { describe, expect, it } from 'vitest';

import { memberCardPayloadOf } from '@/protocol/member-cards.js';

describe('成员卡载荷里的执行导轨', () => {
  it('四类认得出的行原样读出；形状不对的行丢掉，不连累整张卡', () => {
    const card = memberCardPayloadOf({
      id: 'k',
      member: '阿岚',
      workItemId: 'wi-1',
      trail: [
        { kind: 'text', id: 'm1', text: '段落', thinking: true },
        { kind: 'tool', id: 't1', frames: [{ type: 'tool.started', callId: 't1', name: 'Bash' }] },
        { kind: 'tool', id: 't2', frames: [{ type: 'message.delta', text: 'x' }] },
        { kind: 'status', text: '提示', level: 'info' },
        { kind: 'script', text: '<b>x</b>' },
        null,
      ],
    });

    expect(card?.trail).toEqual([
      { kind: 'text', id: 'm1', text: '段落', thinking: true },
      { kind: 'tool', id: 't1', frames: [{ type: 'tool.started', callId: 't1', name: 'Bash' }] },
      { kind: 'status', text: '提示', level: 'info' },
    ]);
  });

  it('没有导轨或导轨一行都认不出时不带这一格', () => {
    const base = { id: 'k', member: '阿岚', workItemId: 'wi-1' };

    expect(memberCardPayloadOf(base)).not.toHaveProperty('trail');
    expect(memberCardPayloadOf({ ...base, trail: [{ kind: 'x' }] })).not.toHaveProperty('trail');
  });
});
