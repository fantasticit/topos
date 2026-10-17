import { describe, expect, it } from 'vitest';

import { parsePages } from '@/pages.js';

describe('parsePages', () => {
  it('逗号分隔的页码与区间，去重升序', () => {
    expect(parsePages('1,3-5', 20)).toEqual([1, 3, 4, 5]);
    expect(parsePages(' 5 , 2-3,3 ', 20)).toEqual([2, 3, 5]);
  });

  it('写法无效答 undefined', () => {
    expect(parsePages('a', 20)).toBeUndefined();
    expect(parsePages('0', 20)).toBeUndefined();
    expect(parsePages('5-3', 20)).toBeUndefined();
    expect(parsePages('1,,2', 20)).toBeUndefined();
  });

  it('超过上限答 too-many，大区间不先展开', () => {
    expect(parsePages('1-21', 20)).toBe('too-many');
    expect(parsePages('1-1000000000', 20)).toBe('too-many');
    expect(parsePages('1-15,30-40', 20)).toBe('too-many');
    expect(parsePages('1-20', 20)).toHaveLength(20);
  });
});
