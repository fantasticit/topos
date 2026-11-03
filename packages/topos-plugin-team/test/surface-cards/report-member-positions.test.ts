// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { memberPositionReport } from '@/surface-cards/report-member-positions.js';

afterEach(() => document.body.replaceChildren());

describe('实例卡位置报告', () => {
  it('保留推送键并按内容根计算不同高度的卡', () => {
    const root = document.createElement('div');
    root.getBoundingClientRect = () => ({ top: 50, height: 400 }) as DOMRect;
    for (const [key, top, height] of [
      ['outer-a', 60, 80],
      ['outer-b', 170, 120],
      ['outer-c', 310, 100],
    ] as const) {
      const card = document.createElement('article');
      card.dataset['revealKey'] = key;
      card.getBoundingClientRect = () => ({ top, height }) as DOMRect;
      root.append(card);
    }
    document.body.append(root);
    expect(memberPositionReport(root)).toEqual({
      height: 400,
      revealOffsets: [
        { key: 'outer-a', top: 10, height: 80 },
        { key: 'outer-b', top: 120, height: 120 },
        { key: 'outer-c', top: 260, height: 100 },
      ],
    });
  });
});
