import { describe, expect, it } from 'vitest';

import { queuedItemsFrom } from '@/platform/host/contracts/queued-item.js';

const base = { id: 'q1', text: '排队的一句', at: 1 };

describe('队列项原样带回宿主回显的提交附注（平台不读内容）', () => {
  it('附注按插件标识整份带回；没写即没有', () => {
    const annotations = { '@fixture/runner': { project: 'D:/project' }, '@fixture/other': {} };
    expect(queuedItemsFrom([{ ...base, annotations }])).toEqual([{ ...base, annotations }]);
    expect(queuedItemsFrom([base])).toEqual([base]);
  });

  it.each(['D:/project', { '@fixture/runner': 'D:/project' }, { '@fixture/runner': ['x'] }])(
    '附注不是「插件标识 → 对象」的形状时整条队列不要：%j',
    (annotations) => {
      expect(queuedItemsFrom([{ ...base, annotations }])).toBeUndefined();
    },
  );
});
