import { describe, expect, it } from 'vitest';

import { queuedItemsFrom } from '@/platform/host/contracts/queued-item.js';

const base = { id: 'q1', text: '排队的一句', at: 1 };

describe('队列项从回显的附注里取回执行目录', () => {
  it('恰好一格附注带着执行目录时取它；没写即没有目录', () => {
    expect(
      queuedItemsFrom([
        {
          ...base,
          annotations: { '@fixture/runner': { project: 'D:/project' }, '@fixture/other': {} },
        },
      ]),
    ).toEqual([{ ...base, externalProject: 'D:/project' }]);
    expect(queuedItemsFrom([{ ...base, annotations: { '@fixture/other': {} } }])).toEqual([base]);
    expect(queuedItemsFrom([base])).toEqual([base]);
  });

  it('两格都带执行目录时说不清是哪一个：不取', () => {
    expect(
      queuedItemsFrom([
        {
          ...base,
          annotations: { '@fixture/a': { project: 'D:/a' }, '@fixture/b': { project: 'D:/b' } },
        },
      ]),
    ).toEqual([base]);
  });

  it.each([
    'D:/project',
    { '@fixture/runner': 'D:/project' },
    { '@fixture/runner': { project: 1 } },
  ])('附注形状不对整条队列不要：%j', (annotations) => {
    expect(queuedItemsFrom([{ ...base, annotations }])).toBeUndefined();
  });
});
