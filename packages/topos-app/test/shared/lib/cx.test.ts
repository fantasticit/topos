import { describe, expect, it } from 'vitest';

import { cx } from '@/shared/lib/cx.js';

describe('cx', () => {
  it('只拼接有内容的 class，丢掉空值', () => {
    expect(cx('a', false, undefined, '', 'b')).toBe('a b');
  });
});
