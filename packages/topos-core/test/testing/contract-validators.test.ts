import { describe, expect, it } from 'vitest';

import { sealedFactProblemOf, validReplayEntryContent } from '@/testing/index';

describe('validReplayEntryContent', () => {
  it('合规条目原样放行', () => {
    const entry = { kind: 'session-started', sessionId: 's1' };

    expect(validReplayEntryContent(entry)).toEqual(entry);
  });

  it('带信封字段、缺必需字段、未知 kind、非对象都被拒', () => {
    expect(
      validReplayEntryContent({ kind: 'session-started', sessionId: 's', seq: 1 }),
    ).toBeUndefined();
    expect(validReplayEntryContent({ kind: 'session-started' })).toBeUndefined();
    expect(validReplayEntryContent({ kind: '没有这种' })).toBeUndefined();
    expect(validReplayEntryContent('x')).toBeUndefined();
    expect(validReplayEntryContent(() => 1)).toBeUndefined();
  });
});

describe('sealedFactProblemOf', () => {
  it('非扩展事件、没有封存格的扩展事件都没有问题', () => {
    expect(sealedFactProblemOf({ type: 'user.message', text: 'x' }, 's1')).toBeUndefined();
    expect(
      sealedFactProblemOf({ type: 'extension', extType: 'a.b' } as never, 's1'),
    ).toBeUndefined();
  });

  it('作证会话不是本会话派生的、或计量格式无效，给出原因', () => {
    expect(
      sealedFactProblemOf(
        { type: 'extension', extType: 'a.b', derivedSessionId: '不是派生id' } as never,
        's1',
      ),
    ).toContain('a.b');
    expect(
      sealedFactProblemOf({ type: 'extension', extType: 'a.b', metric: { bad: 1 } } as never, 's1'),
    ).toContain('计量');
  });
});
