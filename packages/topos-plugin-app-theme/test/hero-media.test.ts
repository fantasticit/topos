import { describe, expect, it } from 'vitest';

import { heroMediaForExtension, heroMediaForType, heroMediaTypeOf } from '@/hero-media.js';

describe('主视觉媒体类型', () => {
  it.each([
    ['PNG', [0x89, 0x50, 0x4e, 0x47], 'image/png'],
    ['JPEG', [0xff, 0xd8, 0xff], 'image/jpeg'],
    ['GIF', [0x47, 0x49, 0x46, 0x38], 'image/gif'],
    ['BMP', [0x42, 0x4d], 'image/bmp'],
    ['WebP', [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 'image/webp'],
  ])('按内容识别 %s', (_name, bytes, expected) => {
    expect(heroMediaTypeOf(Uint8Array.from(bytes))).toBe(expected);
  });

  it('未知内容不猜测', () => {
    expect(heroMediaTypeOf(Uint8Array.from([1, 2, 3]))).toBeUndefined();
  });

  it.each([
    ['image/jpg', { mediaType: 'image/jpeg', extension: '.jpg' }],
    ['IMAGE/GIF', { mediaType: 'image/gif', extension: '.gif' }],
    ['text/plain', undefined],
  ])('按媒体类型取得唯一扩展名：%s', (mediaType, expected) => {
    expect(heroMediaForType(mediaType)).toEqual(expected);
  });

  it.each([
    ['.jpeg', { mediaType: 'image/jpeg', extension: '.jpg' }],
    ['.WEBP', { mediaType: 'image/webp', extension: '.webp' }],
    ['.svg', undefined],
  ])('按扩展名取得唯一媒体类型：%s', (extension, expected) => {
    expect(heroMediaForExtension(extension)).toEqual(expected);
  });
});
