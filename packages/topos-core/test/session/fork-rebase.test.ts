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

  it('把压缩摘要的替换边界重基准到子会话序号', () => {
    const rebased = rebaseForkRecords(
      [
        { seq: 4, value: { type: 'user.message', text: '一' } },
        { seq: 7, value: { type: 'assistant.message', text: '二' } },
        {
          seq: 9,
          value: { type: 'compaction.summary', summary: '摘要', replacesThroughSeq: 7 },
        },
      ],
      2,
    );

    expect(rebased[2]).toEqual({
      type: 'compaction.summary',
      summary: '摘要',
      replacesThroughSeq: 3,
    });
  });

  it('压缩摘要引用未复制的父会话序号时 fail-closed', () => {
    expect(() =>
      rebaseForkRecords(
        [
          {
            seq: 9,
            value: { type: 'compaction.summary', summary: '摘要', replacesThroughSeq: 7 },
          },
        ],
        2,
      ),
    ).toThrow(ForkRebaseError);
  });
});
