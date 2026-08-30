import { describe, expect, it } from 'vitest';
import { EMPTY_TRANSCRIPT, createLedger, reduceAll } from '@/render/model';
import type { ViewEvent } from '@/render/types';

describe('插件多行呈现冻结', () => {
  it('每个事件冻结独立行组，保持所有文本且不进入活跃区', () => {
    const events: ViewEvent[] = [
      { kind: 'plugin-lines', lines: [{ text: 'first' }, { text: 'detail' }] },
      { kind: 'plugin-lines', lines: [{ text: 'second' }] },
    ];
    const state = reduceAll(EMPTY_TRANSCRIPT, events, createLedger());
    expect(state.frozen.map((entry) => entry.body)).toEqual(events);
    expect(new Set(state.frozen.map((entry) => entry.id)).size).toBe(2);
    expect(state.activeTools).toEqual([]);
    expect(state.activeSegments).toEqual([]);
  });
  it('后续事件不能改写已冻结的内容，空内容同样可消费', () => {
    const state = reduceAll(
      EMPTY_TRANSCRIPT,
      [
        { kind: 'plugin-lines', lines: [] },
        { kind: 'plugin-lines', lines: [{ text: 'replacement' }] },
      ],
      createLedger(),
    );
    expect(state.frozen[0]?.body).toEqual({ kind: 'plugin-lines', lines: [] });
    expect(state.frozen[1]?.body).toEqual({
      kind: 'plugin-lines',
      lines: [{ text: 'replacement' }],
    });
  });
});
