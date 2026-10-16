/**
 * PNG 缩略图：**解码 → 缩放 → 重编码**，全部在宿主侧、零外部依赖。
 *
 * 这一组守的是**像素**，不是样子：解出来的字节对不对、缩放是不是真的在取平均、
 * 认不出的变体有没有如实答"做不了"、重编码回来的图还是不是同一张。
 *
 * **样本 PNG 在用例里手工拼**，不借助被测的编码器——否则编解码一起写错时用例照样绿。
 * 拼的时候 CRC 一律写 0：解码器按设计不校验 CRC（内容来自本机对象库，不是网络），
 * 这一条同时把那个设计钉住。
 */
import { deflateSync, crc32 } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { decodePng, encodePng, pngThumbnail, resizeRaster } from '@/png-thumbnail.js';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function chunk(type: string, data: Uint8Array, crc = 0): number[] {
  const length = [
    (data.length >>> 24) & 0xff,
    (data.length >>> 16) & 0xff,
    (data.length >>> 8) & 0xff,
    data.length & 0xff,
  ];
  const name = [...type].map((char) => char.charCodeAt(0));
  return [
    ...length,
    ...name,
    ...data,
    (crc >>> 24) & 0xff,
    (crc >>> 16) & 0xff,
    (crc >>> 8) & 0xff,
    crc & 0xff,
  ];
}

function be32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

interface Header {
  readonly width: number;
  readonly height: number;
  readonly bitDepth?: number;
  readonly colorType: number;
  readonly interlace?: number;
}

function png(header: Header, scanlines: readonly (readonly number[])[]): Uint8Array {
  const ihdr = Uint8Array.from([
    ...be32(header.width),
    ...be32(header.height),
    header.bitDepth ?? 8,
    header.colorType,
    0,
    0,
    header.interlace ?? 0,
  ]);
  const raw = Uint8Array.from(scanlines.flat());
  return Uint8Array.from([
    ...SIGNATURE,
    ...chunk('IHDR', ihdr),
    ...chunk('IDAT', new Uint8Array(deflateSync(raw))),
    ...chunk('IEND', new Uint8Array(0)),
  ]);
}

/** 一张 2×2 的 RGBA 图，四格分别是红 / 绿 / 蓝 / 白，滤波器一律 0（None）。 */
function squares(): Uint8Array {
  return png({ width: 2, height: 2, colorType: 6 }, [
    [0, 255, 0, 0, 255, 0, 255, 0, 255],
    [0, 0, 0, 255, 255, 255, 255, 255, 255],
  ]);
}

describe('PNG 缩略图', () => {
  it('解得出 8 位 RGBA，像素逐字节对上', () => {
    const image = decodePng(squares());

    expect(image).toEqual({
      width: 2,
      height: 2,
      pixels: Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]),
    });
  });

  it('解得出 8 位 RGB，缺的 alpha 补成不透明', () => {
    const image = decodePng(
      png({ width: 2, height: 1, colorType: 2 }, [[0, 10, 20, 30, 40, 50, 60]]),
    );

    expect(image?.pixels).toEqual(Uint8Array.from([10, 20, 30, 255, 40, 50, 60, 255]));
  });

  it('解得出灰度与带 alpha 的灰度，灰度值铺满三个通道', () => {
    const gray = decodePng(png({ width: 2, height: 1, colorType: 0 }, [[0, 9, 200]]));
    const grayAlpha = decodePng(png({ width: 1, height: 1, colorType: 4 }, [[0, 9, 128]]));

    expect(gray?.pixels).toEqual(Uint8Array.from([9, 9, 9, 255, 200, 200, 200, 255]));
    expect(grayAlpha?.pixels).toEqual(Uint8Array.from([9, 9, 9, 128]));
  });

  it('五种滤波器各还原一遍，结果与未滤波的那张一致', () => {
    // 同一张 2×2 RGB：第一行 None，第二行分别用 Sub / Up / Average / Paeth 表达同一批字节。
    const plain = decodePng(
      png({ width: 2, height: 2, colorType: 2 }, [
        [0, 10, 20, 30, 40, 50, 60],
        [0, 70, 80, 90, 100, 110, 120],
      ]),
    );
    const sub = decodePng(
      png({ width: 2, height: 2, colorType: 2 }, [
        [0, 10, 20, 30, 40, 50, 60],
        // Sub：左邻像素做预测子（第一个像素左边视为 0）。
        [1, 70, 80, 90, 30, 30, 30],
      ]),
    );
    const up = decodePng(
      png({ width: 2, height: 2, colorType: 2 }, [
        [0, 10, 20, 30, 40, 50, 60],
        // Up：上一行同位置做预测子。
        [2, 60, 60, 60, 60, 60, 60],
      ]),
    );
    const average = decodePng(
      png({ width: 2, height: 2, colorType: 2 }, [
        [0, 10, 20, 30, 40, 50, 60],
        // Average：floor((左 + 上) / 2)。第一个像素左邻为 0，故预测子是 floor(10/2)=5。
        [3, 65, 70, 75, 45, 45, 45],
      ]),
    );
    const paeth = decodePng(
      png({ width: 2, height: 2, colorType: 2 }, [
        [0, 10, 20, 30, 40, 50, 60],
        // Paeth：第一个像素退化成 Up，其余取左 / 上 / 左上里最接近 a+b-c 的那个。
        [4, 60, 60, 60, 30, 30, 30],
      ]),
    );

    expect(plain?.pixels).toEqual(
      Uint8Array.from([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255]),
    );
    expect(sub?.pixels).toEqual(plain?.pixels);
    expect(up?.pixels).toEqual(plain?.pixels);
    expect(average?.pixels).toEqual(plain?.pixels);
    expect(paeth?.pixels).toEqual(plain?.pixels);
  });

  it('认不出的变体一律答做不了，而不是画一张错的图', () => {
    expect(decodePng(png({ width: 2, height: 1, colorType: 3 }, [[0, 0, 1]]))).toBeUndefined();
    expect(
      decodePng(png({ width: 1, height: 1, bitDepth: 16, colorType: 2 }, [[0, 0, 0, 0, 0, 0, 0]])),
    ).toBeUndefined();
    expect(
      decodePng(png({ width: 2, height: 2, colorType: 6, interlace: 1 }, [[0]])),
    ).toBeUndefined();
    expect(decodePng(Uint8Array.from([1, 2, 3, 4]))).toBeUndefined();
  });

  it('缩放取的是区块平均，不是丢采样', () => {
    const image = decodePng(squares())!;

    const half = resizeRaster(image, 1);

    // 红 + 绿 + 蓝 + 白 的逐通道平均：(255+0+0+255)/4 = 127.5 → 127（向下取整）。
    expect(half).toEqual({ width: 1, height: 1, pixels: Uint8Array.from([127, 127, 127, 255]) });
  });

  it('长边已经在上限之内时原样返回，不做无意义的重采样', () => {
    const image = decodePng(squares())!;

    expect(resizeRaster(image, 8)).toBe(image);
  });

  it('重编码出来的图，CRC 按 PNG 规范填，且能被自己解回同一批像素', () => {
    const image = decodePng(squares())!;

    const bytes = encodePng(image);

    expect([...bytes.slice(0, 8)]).toEqual(SIGNATURE);
    // IEND 是最后 12 字节：长度 0 + 类型 + CRC，CRC 只覆盖类型名。
    expect([...bytes.slice(-4)]).toEqual(be32(crc32(Buffer.from('IEND'))));
    expect(decodePng(bytes)).toEqual(image);
  });

  it('一张大图缩下来，字节数掉一个量级以上', () => {
    const width = 600;
    const height = 400;
    // 伪随机噪声：**刻意让原图压不动**，否则"小了一个量级"可能只是 deflate 的功劳。
    let seed = 0x2545f491;
    const noise = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) & 0xff;
    };
    const scanlines = Array.from({ length: height }, () => [
      0,
      ...Array.from({ length: width * 4 }, () => noise()),
    ]);
    const source = png({ width, height, colorType: 6 }, scanlines);

    const thumbnail = pngThumbnail(source, 60);

    const decoded = decodePng(thumbnail!)!;
    expect(decoded.width).toBe(60);
    expect(decoded.height).toBe(40);
    expect(thumbnail!.byteLength * 10).toBeLessThan(source.byteLength);
  });

  it('解不出来的输入不产出缩略图', () => {
    expect(pngThumbnail(Uint8Array.from([0, 1, 2]), 60)).toBeUndefined();
  });
});
