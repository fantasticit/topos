/**
 * 格式**认定**的纯函数面。
 *
 * 扩展名换算那一半（`retargetExtension` / `extensionOf`）跟着 `image_generate` 去了
 * `@topos/plugin-image-generation`：本包只读图、不落盘，留着一套没有调用者的换算
 * 只会让下一个人以为这里也会写文件。
 *
 * **判据是「按文件头认，不按扩展名认」**：媒体类型要拼进 data URL 发给端点，
 * 把一个 JPEG 标成 `image/png` 发出去，端点要么拒、要么解出一张花屏——而后者不报错。
 */
import { describe, expect, it } from 'vitest';

import { mediaTypeOf } from '@/media.js';

function head(...bytes: number[]): Uint8Array {
  return new Uint8Array([...bytes, 0, 0, 0, 0]);
}

describe('mediaTypeOf', () => {
  it('认得 PNG / JPEG / GIF / BMP', () => {
    expect(mediaTypeOf(head(0x89, 0x50, 0x4e, 0x47))).toBe('image/png');
    expect(mediaTypeOf(head(0xff, 0xd8, 0xff))).toBe('image/jpeg');
    expect(mediaTypeOf(head(0x47, 0x49, 0x46, 0x38))).toBe('image/gif');
    expect(mediaTypeOf(head(0x42, 0x4d))).toBe('image/bmp');
  });

  it('WebP 的特征在偏移 8，前四字节是 RIFF', () => {
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    expect(mediaTypeOf(webp)).toBe('image/webp');
    // 只有 RIFF 没有 WEBP 的（例如 wav）不许被认成图片。
    expect(mediaTypeOf(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56]))) //
      .toBeUndefined();
  });

  it('认不出来就是 undefined，不猜', () => {
    expect(mediaTypeOf(new Uint8Array([1, 2, 3, 4]))).toBeUndefined();
    expect(mediaTypeOf(new Uint8Array([]))).toBeUndefined();
  });
});
