import { describe, expect, it } from 'vitest';

import { parseSurfacePlatformRequest } from '@/surface-bridge.js';

describe('界面实例位置报告', () => {
  it('接受完整位置快照与显式清空', () => {
    const offsets = [{ key: 'a', top: 12.5, height: 40 }];
    expect(
      parseSurfacePlatformRequest('surface.report', { height: 80, revealOffsets: offsets }),
    ).toEqual({
      capability: 'surface.report',
      input: { height: 80, revealOffsets: offsets },
    });
    expect(
      parseSurfacePlatformRequest('surface.report', { height: 0, revealOffsets: [] }),
    ).not.toBeNull();
  });

  it.each<readonly unknown[]>([
    [{ key: '', top: 0, height: 1 }],
    [{ key: 'a', top: -1, height: 1 }],
    [{ key: 'a', top: 0, height: 0 }],
    [{ key: 'a', top: Infinity, height: 1 }],
    [{ key: 'a', top: 0, height: 1, extra: true }],
    [
      { key: 'a', top: 0, height: 1 },
      { key: 'a', top: 1, height: 1 },
    ],
  ])('拒绝无效位置 %j', (revealOffsets) => {
    expect(parseSurfacePlatformRequest('surface.report', { height: 80, revealOffsets })).toBeNull();
  });

  it('拒绝越过报告高度及数量上限的位置', () => {
    expect(
      parseSurfacePlatformRequest('surface.report', {
        height: 80,
        revealOffsets: [{ key: 'a', top: 70, height: 20 }],
      }),
    ).toBeNull();
    expect(
      parseSurfacePlatformRequest('surface.report', {
        height: 100,
        revealOffsets: Array.from({ length: 257 }, (_, index) => ({
          key: String(index),
          top: 0,
          height: 1,
        })),
      }),
    ).toBeNull();
  });
});
