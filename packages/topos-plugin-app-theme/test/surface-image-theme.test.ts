import { describe, expect, it } from 'vitest';

import { extractImagePalette, userThemePackOf } from '@/surface/image-theme.js';

function solid(red: number, green: number, blue: number) {
  return { data: [red, green, blue, 255, red, green, blue, 255] };
}

describe('图片主题由插件 surface 创建', () => {
  it('同一图片像素稳定产出同一色板', () => {
    expect(extractImagePalette(solid(40, 48, 140))).toEqual(
      extractImagePalette(solid(40, 48, 140)),
    );
    expect(extractImagePalette(solid(240, 180, 120)).appearance).toBe('light');
  });

  it('同一图片内容产出稳定 id，主题包不带可执行内容', () => {
    const palette = extractImagePalette(solid(40, 48, 140));
    const first = userThemePackOf('data:image/png;base64,AA', palette);
    const second = userThemePackOf('data:image/png;base64,AA', palette);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      schemaVersion: 1,
      origin: 'user',
      hero: 'data:image/png;base64,AA',
    });
    expect(JSON.stringify(first)).not.toContain('<script');
  });
});
