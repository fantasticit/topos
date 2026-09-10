/**
 * 放大那一程的起点算得对不对。
 *
 * 这段算式是整程里唯一算得出对错的部分——组件用例跑在 jsdom 上，那里每个矩形都是
 * 0×0，把它留在组件里等于没有任何一处守着它。
 */
import { describe, expect, it } from 'vitest';

import { flipTransformOf } from '@/features/conversation/model/transcript/image-lightbox-motion.js';

describe('放大的起始变换', () => {
  it('位移是两个左上角的差，缩放是两条边的比', () => {
    const transform = flipTransformOf(
      { left: 120, top: 300, width: 160, height: 90 },
      { left: 20, top: 40, width: 800, height: 450 },
    );

    expect(transform).toBe('translate(100px, 260px) scale(0.2, 0.2)');
  });

  it('两条边比例不同时各缩各的——不许拿一个比例硬套，那会把图拉变形', () => {
    const transform = flipTransformOf(
      { left: 0, top: 0, width: 200, height: 50 },
      { left: 0, top: 0, width: 400, height: 400 },
    );

    expect(transform).toBe('translate(0px, 0px) scale(0.5, 0.125)');
  });

  it('量不出来就答不出来，由调用方直接落到终态', () => {
    const target = { left: 0, top: 0, width: 400, height: 400 };

    expect(flipTransformOf(undefined, target)).toBeUndefined();
    expect(flipTransformOf({ left: 0, top: 0, width: 0, height: 10 }, target)).toBeUndefined();
    expect(
      flipTransformOf({ left: 0, top: 0, width: 10, height: 10 }, { ...target, width: 0 }),
    ).toBeUndefined();
    expect(
      flipTransformOf({ left: 0, top: 0, width: 10, height: 10 }, { ...target, height: 0 }),
    ).toBeUndefined();
  });
});
