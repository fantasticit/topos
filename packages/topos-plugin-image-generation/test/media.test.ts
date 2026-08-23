/**
 * 格式认定与扩展名换算的纯函数面。
 *
 * 本包两样都要：**认**端点回来的字节是什么格式，再据此**换**落盘那个文件的扩展名。
 * `retargetExtension` 那几条边界（没有扩展名、隐藏文件、目录名里带点、jpg/jpeg 同义）
 * 单独列出来，是因为它们决定盘上那个文件叫什么——而叫错的后果不报错。
 */
import { describe, expect, it } from 'vitest';

import { extensionOf, mediaTypeOf, retargetExtension } from '@/media.js';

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

describe('extensionOf', () => {
  it('给出落盘用的扩展名，不认识的类型即 undefined', () => {
    expect(extensionOf('image/png')).toBe('.png');
    expect(extensionOf('image/webp')).toBe('.webp');
    expect(extensionOf('image/svg+xml')).toBeUndefined();
  });
});

describe('retargetExtension', () => {
  it('一致时原样返回——调用方据「是不是同一个字符串」判断要不要说改名', () => {
    expect(retargetExtension('out/a.png', 'image/png')).toBe('out/a.png');
    expect(retargetExtension('out/a.PNG', 'image/png')).toBe('out/a.PNG');
  });

  it('jpg 与 jpeg 是同一个，不来回改名', () => {
    expect(retargetExtension('out/a.jpeg', 'image/jpeg')).toBe('out/a.jpeg');
    expect(retargetExtension('out/a.jpg', 'image/jpeg')).toBe('out/a.jpg');
  });

  it('不一致时换成实际格式的那个', () => {
    expect(retargetExtension('out/a.png', 'image/webp')).toBe('out/a.webp');
  });

  it('没有扩展名时补一个，而不是把路径里别处的点当扩展名切掉', () => {
    expect(retargetExtension('out/a', 'image/png')).toBe('out/a.png');
    expect(retargetExtension('out/v1.2/cat', 'image/png')).toBe('out/v1.2/cat.png');
  });

  it('以点开头的是隐藏文件名，不是扩展名', () => {
    expect(retargetExtension('out/.cover', 'image/png')).toBe('out/.cover.png');
  });

  it('不认识的媒体类型一律原样返回，不去编一个扩展名', () => {
    expect(retargetExtension('out/a.png', 'image/svg+xml')).toBe('out/a.png');
  });
});
