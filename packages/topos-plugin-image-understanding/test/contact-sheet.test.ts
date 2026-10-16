/**
 * 联系表的版面：大图只缩不放、每格封顶，解不了的格式整张放弃（由调用方改走分片）。
 */
import jpeg from 'jpeg-js';
import pngjs from 'pngjs';
import { describe, expect, it } from 'vitest';

import { composeContactSheet } from '@/contact-sheet.js';
import { splitNumbered } from '@/numbering.js';
import { decodeImage } from '@/raster.js';

function png(width: number, height: number): Uint8Array {
  return new Uint8Array(pngjs.PNG.sync.write(new pngjs.PNG({ width, height })));
}

describe('联系表', () => {
  it('超过格子上限的大图被缩小，整张表不会随原图线性变大', () => {
    const sheet = composeContactSheet([
      { bytes: png(4000, 2000), mediaType: 'image/png' },
      { bytes: png(40, 30), mediaType: 'image/png' },
    ]);
    const decoded = jpeg.decode(sheet?.bytes ?? new Uint8Array(), { useTArray: true });

    expect(sheet?.mediaType).toBe('image/jpeg');
    expect(decoded.width).toBeLessThan(1024 + 64 + 16 * 3 + 1);
    expect(decoded.height).toBeLessThan(512 + 16 * 2 + 1);
  });

  it('有一张解不了即放弃拼表', () => {
    const sheet = composeContactSheet([
      { bytes: png(10, 10), mediaType: 'image/png' },
      { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0]), mediaType: 'image/png' },
    ]);

    expect(sheet).toBeUndefined();
  });
});

describe('解码前的像素上限', () => {
  it('PNG 按 IHDR 里的宽高判，超限不解码', () => {
    const image = { bytes: png(100, 100), mediaType: 'image/png' };

    expect(decodeImage(image)?.width).toBe(100);
    expect(decodeImage(image, 0.005)).toBeUndefined();
  });

  it('JPEG 同一条上限', () => {
    const data = new Uint8Array(100 * 100 * 4);
    const image = {
      bytes: new Uint8Array(jpeg.encode({ data, width: 100, height: 100 }, 80).data),
      mediaType: 'image/jpeg',
    };

    expect(decodeImage(image)?.width).toBe(100);
    expect(decodeImage(image, 0.005)).toBeUndefined();
  });
});

describe('按序号拆回', () => {
  it('记号齐全且按序即拆开', () => {
    expect(splitNumbered('【图 1】甲\n【图 2】乙', 2)).toEqual(['甲', '乙']);
  });

  it.each([
    ['缺一段', '【图 1】甲', 2],
    ['乱序', '【图 2】乙\n【图 1】甲', 2],
    ['重复', '【图 1】甲\n【图 1】乙', 2],
  ] as const)('%s 即不拆', (_, answer, count) => {
    expect(splitNumbered(answer, count)).toBeUndefined();
  });
});
