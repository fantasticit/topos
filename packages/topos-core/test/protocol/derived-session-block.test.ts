import { describe, expect, it } from 'vitest';

import { extensionDisplayOf } from '@/protocol/projection-materialization';

const entry = {
  kind: 'derived-session',
  sessionId: 'parent--fix-local-1',
  label: '查看记录',
  title: '合成记录',
  subject: '该过程',
} as const;

describe('派生会话执行记录入口块（U11 第五种块）', () => {
  it('合规的入口块随描述一起封存，收尾标记只许布尔', () => {
    expect(extensionDisplayOf({ title: '卡', blocks: [entry] })).toEqual({
      title: '卡',
      blocks: [entry],
    });
    expect(
      extensionDisplayOf({ title: '卡', blocks: [{ ...entry, settled: true }] })?.blocks,
    ).toEqual([{ ...entry, settled: true }]);
    expect(extensionDisplayOf({ title: '卡', blocks: [{ ...entry, settled: 'yes' }] })).toBe(
      undefined,
    );
  });

  it('标识不是派生会话格式、称呼缺一格或多出未知键时整份拒收', () => {
    const rejected = [
      { ...entry, sessionId: 'parent' },
      { ...entry, sessionId: 'parent--x-local' },
      { ...entry, label: '' },
      { ...entry, title: undefined },
      { ...entry, subject: '  '.trim() },
      { ...entry, href: 'https://127.0.0.1/' },
    ];
    for (const block of rejected) {
      expect(extensionDisplayOf({ title: '卡', blocks: [block] })).toBeUndefined();
    }
  });
});
