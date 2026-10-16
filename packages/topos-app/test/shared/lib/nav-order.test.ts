import { describe, expect, it } from 'vitest';

import { splitAtOrder } from '@/shared/lib/nav-order.js';

describe('一级入口按 order 切分', () => {
  const items = [
    { id: 'a', order: 0 },
    { id: 'b', order: 100 },
    { id: 'c', order: 200 },
  ];

  it('order 小于枢轴的在前，其余在后，保持输入顺序', () => {
    expect(splitAtOrder(items, 50)).toEqual({ before: [items[0]], after: [items[1], items[2]] });
  });

  it('等于枢轴的归后：平台入口排在同序的插件入口之前', () => {
    const split = splitAtOrder(items, 100);
    expect(split.before.map((one) => one.id)).toEqual(['a']);
    expect(split.after.map((one) => one.id)).toEqual(['b', 'c']);
  });

  it('没有声明 order 的当作 0', () => {
    expect(splitAtOrder([{ id: 'x', order: undefined }], 10).before).toHaveLength(1);
  });

  it('枢轴小于全部时前段为空，大于全部时后段为空', () => {
    expect(splitAtOrder(items, -1).before).toEqual([]);
    expect(splitAtOrder(items, 999).after).toEqual([]);
  });
});
