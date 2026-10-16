/**
 * 图片缩略图提供方：`preview.seam` 上此前**没有任何一个提供方认识图片**。
 *
 * 这一组守的全是行为：小图原样当缩略图（不白白重编码一遍）、大 PNG 真的缩下来、
 * 缩不动的格式如实答"没有"而不是抛异常、同一份摘要只算一遍、太大的连读都不读。
 */
import { deflateSync } from 'node:zlib';

import { describe, expect, it, vi } from 'vitest';

import {
  THUMBNAIL_MAX_EDGE,
  THUMBNAIL_MAX_INPUT_BYTES,
  THUMBNAIL_PASSTHROUGH_BYTES,
  createImageThumbnailProvider,
  sniffImageMediaType,
} from '@/image-preview.js';
import { decodePng } from '@topos/document-render';
import type { PreviewInput } from '@topos/core';

function be32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function chunk(type: string, data: readonly number[]): number[] {
  return [
    ...be32(data.length),
    ...[...type].map((char) => char.charCodeAt(0)),
    ...data,
    0,
    0,
    0,
    0,
  ];
}

/** 一张 width×height 的 8 位 RGBA PNG，内容是噪声——**刻意让它压不动**。 */
function bigPng(width: number, height: number): Uint8Array {
  let seed = 0x9e3779b9;
  const next = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) & 0xff;
  };
  const raw = Uint8Array.from(
    Array.from({ length: height }, () => [0, ...Array.from({ length: width * 4 }, next)]).flat(),
  );
  return Uint8Array.from([
    137,
    80,
    78,
    71,
    13,
    10,
    26,
    10,
    ...chunk('IHDR', [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
    ...chunk('IDAT', [...new Uint8Array(deflateSync(raw))]),
    ...chunk('IEND', []),
  ]);
}

function inputOf(overrides: Partial<PreviewInput> & { bytes: number }): PreviewInput {
  return {
    locator: 'blob://source',
    mediaType: 'image/png',
    name: 'shot.png',
    digest: 'sha256-source',
    read: async () => new Uint8Array(0),
    write: async () => 'blob://derived',
    ...overrides,
  };
}

describe('图片缩略图提供方', () => {
  it('认图片媒体类型，也认光有名字那一档', () => {
    const provider = createImageThumbnailProvider();

    expect(provider.supports('image/png', 'a.png')).toBe(true);
    expect(provider.supports('application/octet-stream', 'a.webp')).toBe(true);
    expect(provider.supports('application/octet-stream', 'a.psd')).toBe(false);
    expect(provider.supports('text/plain', 'notes.txt')).toBe(false);
  });

  it('小图原样当缩略图：不读内容、不重编码、定位符就是原件那一个', async () => {
    const read = vi.fn(async () => new Uint8Array(0));
    const write = vi.fn(async () => 'blob://derived');
    const provider = createImageThumbnailProvider();

    const preview = await provider.generate(
      inputOf({
        bytes: THUMBNAIL_PASSTHROUGH_BYTES,
        mediaType: 'image/jpeg',
        name: 'a.jpg',
        read,
        write,
      }),
    );

    expect(preview.thumbnail).toBe('blob://source');
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('大 PNG 真的缩下来：写回派生内容，长边不超过上限', async () => {
    const source = bigPng(900, 500);
    const written: Uint8Array[] = [];
    const provider = createImageThumbnailProvider();

    const preview = await provider.generate(
      inputOf({
        bytes: source.byteLength,
        read: async () => source,
        write: async (content) => {
          written.push(content);
          return 'blob://derived';
        },
      }),
    );

    expect(preview.thumbnail).toBe('blob://derived');
    const decoded = decodePng(written[0]!)!;
    expect(Math.max(decoded.width, decoded.height)).toBe(THUMBNAIL_MAX_EDGE);
    expect(written[0]!.byteLength).toBeLessThan(source.byteLength);
  });

  it('大图但不是 PNG：答不出缩略图，而不是抛异常', async () => {
    const provider = createImageThumbnailProvider();

    const preview = await provider.generate(
      inputOf({
        bytes: THUMBNAIL_PASSTHROUGH_BYTES + 1,
        mediaType: 'image/jpeg',
        name: 'photo.jpg',
        read: async () => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]),
      }),
    );

    expect(preview.thumbnail).toBeUndefined();
  });

  it('超过读取上限的连内容都不读', async () => {
    const read = vi.fn(async () => new Uint8Array(0));
    const provider = createImageThumbnailProvider();

    const preview = await provider.generate(
      inputOf({ bytes: THUMBNAIL_MAX_INPUT_BYTES + 1, read }),
    );

    expect(preview.thumbnail).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it('同一份摘要只算一遍', async () => {
    const source = bigPng(700, 400);
    const read = vi.fn(async () => source);
    const provider = createImageThumbnailProvider();

    const first = await provider.generate(inputOf({ bytes: source.byteLength, read }));
    const second = await provider.generate(inputOf({ bytes: source.byteLength, read }));

    expect(second.thumbnail).toBe(first.thumbnail);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('取内容失败时这一次不进缓存，下一次还会重试', async () => {
    const source = bigPng(700, 400);
    let attempt = 0;
    const read = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('对象库这会儿读不到');
      }
      return source;
    });
    const provider = createImageThumbnailProvider();

    // 取不到内容是**抛出去**的：接缝据此把这一次记成 `provider-failed`，
    // 与"接了提供方但它没给出东西"分得开（`preview/types.ts` 的三档降级）。
    await expect(provider.generate(inputOf({ bytes: source.byteLength, read }))).rejects.toThrow();
    const second = await provider.generate(inputOf({ bytes: source.byteLength, read }));

    expect(second.thumbnail).toBe('blob://derived');
  });

  it('先按字节签名认类型，签名认不出才退到扩展名，两边都认不出就答不出来', () => {
    const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

    expect(sniffImageMediaType(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(
      'image/png',
    );
    expect(sniffImageMediaType(Uint8Array.from([0xff, 0xd8, 0xff]))).toBe('image/jpeg');
    expect(sniffImageMediaType(Uint8Array.from(ascii('GIF89a')))).toBe('image/gif');
    expect(
      sniffImageMediaType(Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP')])),
    ).toBe('image/webp');
    expect(sniffImageMediaType(Uint8Array.from(ascii('<svg xmlns=')), 'logo.svg')).toBe(
      'image/svg+xml',
    );
    // **签名说了话就不许扩展名翻案**：一份改名成 `.jpg` 的 PNG 仍然是 PNG。
    expect(sniffImageMediaType(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), 'a.jpg')).toBe(
      'image/png',
    );
    expect(sniffImageMediaType(Uint8Array.from([1, 2, 3, 4]), 'a.bin')).toBeUndefined();
  });
});
