import { expect, it } from 'vitest';
import { validSurfaceColors } from '@/surface-colors.js';

it('主题闭集拒绝额外属性、非字符串、资源URL与CSS声明注入', () => {
  expect(validSurfaceColors(undefined)).toBe(true);
  expect(validSurfaceColors({ '--surface-card': 'inherit' })).toBe(true);
  for (const value of [
    null,
    [],
    { background: 'inherit' },
    { '--surface-card': 1 },
    { '--surface-card': 'url(/asset)' },
    { '--surface-card': 'inherit;display:none' },
  ]) {
    expect(validSurfaceColors(value)).toBe(false);
  }
});
