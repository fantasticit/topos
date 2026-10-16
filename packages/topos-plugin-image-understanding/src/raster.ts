/**
 * 拼联系表用的那几样像素操作：解码、缩小、贴图、画序号。全是纯 JS，不带原生依赖——
 * 插件随桌面端与命令行两处分发，原生模块要按平台各打一份，交叉编译最容易在这里出事。
 *
 * 只解 PNG 与 JPEG（`pngjs` / `jpeg-js`）。GIF / BMP / WebP 解不了，调用方据
 * `decodeImage` 返回 `undefined` 改走「多张图分片发出」那条路，不在这里猜。
 */
import jpeg from 'jpeg-js';
import pngjs from 'pngjs';

import type { ImageBytes } from './types.js';

/** RGBA，每像素四字节，行优先。 */
export interface Raster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/**
 * 解码前允许的最大像素数（百万）。解码后每像素占 4 字节，4000 万像素就是 160 MB——
 * 一张恶意或误传的超大图足以把宿主进程撑爆，而联系表每格最终只有 1024 像素见方。
 */
export const MAX_DECODE_MEGAPIXELS = 40;

/** PNG 的宽高写在 IHDR 里（偏移 16 与 20，大端），不必解码就读得到。 */
function pngPixels(bytes: Uint8Array): number {
  if (bytes.byteLength < 24) {
    return Number.POSITIVE_INFINITY;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(16) * view.getUint32(20);
}

/** 解码出 RGBA；格式解不了、文件坏了或像素超限即 `undefined`。 */
export function decodeImage(
  image: ImageBytes,
  maxMegapixels = MAX_DECODE_MEGAPIXELS,
): Raster | undefined {
  try {
    if (image.mediaType === 'image/png') {
      if (pngPixels(image.bytes) > maxMegapixels * 1_000_000) {
        return undefined;
      }
      const decoded = pngjs.PNG.sync.read(Buffer.from(image.bytes));
      return { width: decoded.width, height: decoded.height, data: decoded.data };
    }
    if (image.mediaType === 'image/jpeg') {
      return jpeg.decode(image.bytes, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: maxMegapixels,
      });
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function blankRaster(width: number, height: number, gray = 255): Raster {
  const data = new Uint8Array(width * height * 4).fill(gray);
  return { width, height, data };
}

/**
 * 按面积平均缩小到 `width × height`（只缩不放）。最近邻会把截图里的细字吃掉，而识图
 * 最常见的用途恰恰是认字。透明像素按白底合成：联系表本身是白底。
 */
export function shrink(source: Raster, width: number, height: number): Raster {
  const out = blankRaster(width, height);
  const sx = source.width / width;
  const sy = source.height / height;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      averageInto(source, x0, x1, y0, y1, out, (y * width + x) * 4);
    }
  }
  return out;
}

function averageInto(
  source: Raster,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  out: Raster,
  at: number,
): void {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * source.width + x) * 4;
      const alpha = (source.data[i + 3] ?? 255) / 255;
      r += (source.data[i] ?? 0) * alpha + 255 * (1 - alpha);
      g += (source.data[i + 1] ?? 0) * alpha + 255 * (1 - alpha);
      b += (source.data[i + 2] ?? 0) * alpha + 255 * (1 - alpha);
      n += 1;
    }
  }
  out.data[at] = Math.round(r / n);
  out.data[at + 1] = Math.round(g / n);
  out.data[at + 2] = Math.round(b / n);
  out.data[at + 3] = 255;
}

/** 把 `tile` 原样贴到 `target` 的 (left, top)。调用方保证不越界。 */
export function blit(target: Raster, tile: Raster, left: number, top: number): void {
  for (let y = 0; y < tile.height; y += 1) {
    const from = y * tile.width * 4;
    target.data.set(
      tile.data.subarray(from, from + tile.width * 4),
      ((top + y) * target.width + left) * 4,
    );
  }
}

function fillRect(target: Raster, left: number, top: number, w: number, h: number, gray: number) {
  for (let y = top; y < top + h; y += 1) {
    const row = (y * target.width + left) * 4;
    for (let x = 0; x < w; x += 1) {
      target.data.set([gray, gray, gray, 255], row + x * 4);
    }
  }
}

/** 5×7 点阵数字，每行一个五位掩码，高位在左。 */
const DIGITS: Readonly<Record<string, readonly number[]>> = {
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
};

/** 序号牌的边长（像素）：黑底白字，压在每格左上角。 */
export const LABEL_SCALE = 6;

/** 在 (left, top) 画一块黑底白字的序号牌。 */
export function drawLabel(target: Raster, label: string, left: number, top: number): void {
  const pad = LABEL_SCALE;
  const glyphW = 5 * LABEL_SCALE;
  const width = pad * 2 + label.length * glyphW + (label.length - 1) * LABEL_SCALE;
  fillRect(target, left, top, width, pad * 2 + 7 * LABEL_SCALE, 0);
  [...label].forEach((char, index) => {
    const rows = DIGITS[char] ?? [];
    const x0 = left + pad + index * (glyphW + LABEL_SCALE);
    rows.forEach((mask, row) => {
      for (let col = 0; col < 5; col += 1) {
        if ((mask >> (4 - col)) & 1) {
          fillRect(
            target,
            x0 + col * LABEL_SCALE,
            top + pad + row * LABEL_SCALE,
            LABEL_SCALE,
            LABEL_SCALE,
            255,
          );
        }
      }
    });
  });
}

/** 编成 JPEG：联系表是给模型看的，体积比无损要紧。 */
export function encodeJpeg(raster: Raster): ImageBytes {
  const encoded = jpeg.encode(
    { width: raster.width, height: raster.height, data: raster.data },
    JPEG_QUALITY,
  );
  return { bytes: new Uint8Array(encoded.data), mediaType: 'image/jpeg' };
}

const JPEG_QUALITY = 85;
