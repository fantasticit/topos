import { expect, it } from 'vitest';
import {
  wallpaperTextContrast,
  wallpaperVisibilityLimit,
} from '@/shared/theme/wallpaper-contrast.js';
it.each(['light', 'dark'] as const)('可见度整数上限恰好满足正文阈值：%s', (scheme) => {
  const limit = wallpaperVisibilityLimit(scheme);
  expect(wallpaperTextContrast(scheme, limit)).toBeGreaterThanOrEqual(4.5);
  expect(wallpaperTextContrast(scheme, limit + 1)).toBeLessThan(4.5);
});
it('自定义图片按实际平均颜色动态放宽或收紧', () => {
  expect(wallpaperVisibilityLimit('light', [1, 1, 1])).toBe(100);
  expect(wallpaperVisibilityLimit('dark', [0, 0, 0])).toBe(100);
  expect(wallpaperVisibilityLimit('light', [0, 0, 0])).toBeLessThan(100);
});
