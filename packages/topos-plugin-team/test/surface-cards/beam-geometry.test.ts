import { describe, expect, it } from 'vitest';

import { beamGeometryOf } from '@/surface-cards/beam-geometry.js';

describe('运行中描边的路径', () => {
  it('极高卡仍沿实际四边成环，亮头保持固定长度', () => {
    const geometry = beamGeometryOf(900, 4153, 12);
    expect(geometry.perimeter).toBeCloseTo(2 * (900 + 4153 - 4 * 12) + 2 * Math.PI * 12);
    expect(geometry.dash).toBe(72);
    expect(geometry.gap).toBeCloseTo(geometry.perimeter - 72);
  });

  it('收起或窄窗后按新尺寸重新计算，圆角不会越过短边', () => {
    const long = beamGeometryOf(390, 4153, 12);
    const short = beamGeometryOf(390, 80, 80);
    expect(short.radius).toBe(39);
    expect(short.perimeter).toBeLessThan(long.perimeter);
    expect(short.dash + short.gap).toBeCloseTo(short.perimeter);
  });
});
