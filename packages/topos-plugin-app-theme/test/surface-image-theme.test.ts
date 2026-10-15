import { describe, expect, it } from 'vitest';

import { extractImagePalette, readImageFile, userThemePackOf } from '@/surface/image-theme.js';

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

  it.each([
    ['PNG', 'image/png', '89504e470d0a1a0a'],
    ['JPEG', 'image/jpeg', 'ffd8ff00'],
    ['GIF', 'image/gif', '474946383961'],
    ['BMP', 'image/bmp', '424d0000'],
    ['WebP', 'image/webp', '524946460000000057454250'],
  ])('%s 导入按内容而非文件声明确定媒体类型', async (_name, mediaType, hex) => {
    const bytes = Buffer.from(hex, 'hex');
    const file = new File([bytes], 'hero.bin', { type: 'image/png' });

    await expect(readImageFile(file)).resolves.toBe(
      `data:${mediaType};base64,${bytes.toString('base64')}`,
    );
  });
});
