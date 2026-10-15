import { describe, expect, it } from 'vitest';

import { ForkRebaseError, rebaseForkRecords } from '@/session/fork-rebase';
import type { SessionEvent } from '@/session/types';

describe('session/fork-rebase 序号映射', () => {
  it('父会话序号重复时拒绝构造不完整映射', () => {
    expect(() =>
      rebaseForkRecords(
        [
          { seq: 1, value: { type: 'user.message', text: '一' } },
          { seq: 1, value: { type: 'user.message', text: '二' } },
        ],
        2,
      ),
    ).toThrow(ForkRebaseError);
  });

  it('不解释也不改写未登记的插件 payload', () => {
    const event: SessionEvent = {
      type: 'extension',
      extType: '@fixture/owner.event',
      payload: { targetSeq: 1, nested: { pendingSeq: 2 } },
    };

    const rebased = rebaseForkRecords([{ seq: 4, value: event }], 2);

    expect(rebased).toEqual([event]);
  });

  it('把内联 replace 判定的替换边界重基准到子会话序号，载荷原样不动', () => {
    const rebased = rebaseForkRecords(
      [
        { seq: 4, value: { type: 'user.message', text: '一' } },
        { seq: 7, value: { type: 'assistant.message', text: '二' } },
        { seq: 9, value: replacing(7) },
      ],
      2,
    );

    expect(rebased[2]).toEqual(replacing(3));
  });

  it('内联 replace 引用未复制的父会话序号时 fail-closed', () => {
    expect(() => rebaseForkRecords([{ seq: 9, value: replacing(7) }], 2)).toThrow(ForkRebaseError);
  });
});

/** 合成插件的一条替换事件：边界只住在内联判定里，载荷是插件自己的。 */
function replacing(throughSeq: number): SessionEvent {
  return {
    type: 'extension',
    extType: '@fixture/rewriter.summary',
    payload: { note: 'owner 私有' },
    modelProjection: {
      version: 1,
      kind: 'operation',
      operation: {
        kind: 'replace',
        role: 'user',
        replacesThroughSeq: throughSeq,
        content: [{ kind: 'text', text: '摘要' }],
      },
    },
  };
}
