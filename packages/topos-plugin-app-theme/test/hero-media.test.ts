import { describe, expect, it } from 'vitest';

import { heroMediaTypeOf } from '@/hero-media.js';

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
});
