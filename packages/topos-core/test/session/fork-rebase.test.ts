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
});
