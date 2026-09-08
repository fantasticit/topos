import { describe, expect, it } from 'vitest';

import {
  lastUserRowId,
  lastUserSignal,
} from '@/features/conversation/model/transcript/last-user-row.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

function row(one: Partial<GuiRow> & { id: string }): GuiRow {
  return { kind: 'text', frozen: false, ...one } as GuiRow;
}

describe('最后一条用户消息', () => {
  it('从后往前找，助手那一侧的行不算', () => {
    expect(
      lastUserRowId([
        row({ id: 'u1', role: 'user' }),
        row({ id: 'a1', role: 'assistant' }),
        row({ id: 'u2', role: 'user' }),
        row({ id: 'a2', role: 'assistant' }),
      ]),
    ).toBe('u2');
  });

  it('一句话都还没说时没有答案', () => {
    expect(lastUserRowId([])).toBeUndefined();
    expect(lastUserRowId([row({ id: 'a1', role: 'assistant' })])).toBeUndefined();
  });
});

describe('用户最近一次把话交出去', () => {
  const rows = [row({ id: 'u1', role: 'user' }), row({ id: 'a1', role: 'assistant' })];

  it('本轮还在跑时发送不产生转录行，但队列变了也算一次', () => {
    const before = lastUserSignal(rows, []);
    const after = lastUserSignal(rows, [{ id: 'q1', text: '再补一句', at: 2 }]);
    expect(after).not.toBe(before);
  });

  it('模型那一侧长内容不算——转录与队列都没动', () => {
    expect(lastUserSignal([...rows, row({ id: 'a2', role: 'assistant' })], [])).toBe(
      lastUserSignal(rows, []),
    );
  });

  it('取的是最近交出去的那一项，不是数组末位', () => {
    const items = [
      { id: 'q1', text: '先说的', at: 1 },
      { id: 'q2', text: '后说的', at: 2 },
    ];
    // 拖拽改序把后说的那句挪到了前面：执行顺序变了，"最近说了什么"没变。
    expect(lastUserSignal(rows, [items[1]!, items[0]!])).toBe(lastUserSignal(rows, items));
  });

  it('改序、插队这些动作不该把人拽到底部', () => {
    const items = [
      { id: 'q1', text: '甲', at: 10 },
      { id: 'q2', text: '乙', at: 20 },
      { id: 'q3', text: '丙', at: 30 },
    ];
    const before = lastUserSignal(rows, items);
    // 「立即执行」把丙提到队首——数组末位换了人，而没有人交出新的话。
    expect(lastUserSignal(rows, [items[2]!, items[0]!, items[1]!])).toBe(before);
  });

  it('两项撞上同一毫秒时，改序照样不改信号', () => {
    const items = [
      { id: 'q1', text: '甲', at: 42 },
      { id: 'q2', text: '乙', at: 42 },
    ];
    expect(lastUserSignal(rows, [items[1]!, items[0]!])).toBe(lastUserSignal(rows, items));
  });

  it('两个来源各占一个键空间，标识撞上也不会把跳转吞掉', () => {
    expect(lastUserSignal([row({ id: 'x', role: 'user' })], [])).not.toBe(
      lastUserSignal([], [{ id: 'x', text: '', at: 1 }]),
    );
  });

  it('一句话都还没交出去时没有信号', () => {
    expect(lastUserSignal([], [])).toBeUndefined();
  });
});
