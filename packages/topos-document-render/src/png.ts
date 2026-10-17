/**
 * PNG 的解码 / 缩放 / 重编码。**零外部依赖，只用 `node:zlib`。**
 *
 * ## 为什么是自己写，而不是装一个库
 *
 * 缩略图必须在**宿主这一侧**生成：转录一屏可能有十几张图，把 1.9 MB 的原图逐张搬进
 * webview 才由 CSS 缩下来，等于把那笔账原样付掉——用户抱怨的正是这一屏。
 *
 * 而宿主这一侧能用的现成件只有两类：**原生扩展**（`sharp` 一类）与**纯 JS 解码器**。
 * 前者被交叉编译挡死——桌面端在 macOS 上交叉编译 Windows 包，一个带 `.node` 的依赖
 * 会安静地打出一个"装得上、起不来"的包（项目里的桌面打包技能有完整说明）。后者
 * 要为一件几百行的事引进一棵新的依赖树。所以这里只做 PNG，用 Node 自带的 zlib。
 *
 * ## 支持面写在明处（认不出就答"做不了"，不画一张错的图）
 *
 * 只解 **8 位、非隔行、颜色类型 0 / 2 / 4 / 6**。这四档覆盖所有截图工具的产物，
 * 而这一屏的现场就是四张截图。调色板（类型 3）、16 位与隔行一律返回 `undefined`——
 * **半懂不懂地猜一张图出来，比说不出话更糟**：屏幕上会出现一张颜色全错的缩略图，
 * 而没有任何一处说得出为什么。
 *
 * ## 不校验 CRC
 *
 * 输入来自本机对象库（内容寻址，摘要已经在存的时候比过一遍），不是网络。再算一遍
 * 只是重复劳动。**写出去的那一份仍按规范填 CRC**（`zlib.crc32`）：读它的是浏览器，
 * 不是本模块。
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib';

/** 一张解开的位图，像素恒为 RGBA 四通道，逐行紧排。 */
export interface RasterImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

const SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
/** 颜色类型 → 每像素采样数。类型 3（调色板）不在表上，也就走不进解码。 */
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 4: 2, 6: 4 };

function readU32(bytes: Uint8Array, at: number): number {
  return (
    (((bytes[at] ?? 0) << 24) |
      ((bytes[at + 1] ?? 0) << 16) |
      ((bytes[at + 2] ?? 0) << 8) |
      (bytes[at + 3] ?? 0)) >>>
    0
  );
}

function writeU32(target: Uint8Array, at: number, value: number): void {
  target[at] = (value >>> 24) & 0xff;
  target[at + 1] = (value >>> 16) & 0xff;
  target[at + 2] = (value >>> 8) & 0xff;
  target[at + 3] = value & 0xff;
}

function hasSignature(bytes: Uint8Array): boolean {
  return SIGNATURE.every((byte, index) => bytes[index] === byte);
}

interface PngHeader {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
}

/** IHDR 里那七个字段，只留下解码用得上的三项；任何一档不支持即答 `undefined`。 */
function headerOf(data: Uint8Array): PngHeader | undefined {
  const width = readU32(data, 0);
  const height = readU32(data, 4);
  const channels = CHANNELS[data[9] ?? -1];
  if (width === 0 || height === 0 || channels === undefined) {
    return undefined;
  }
  // 位深、隔行：两者都不是"渲染得差一点"，而是"按 8 位非隔行去解会得到一张错的图"。
  if (data[8] !== 8 || data[12] !== 0) {
    return undefined;
  }
  return { width, height, channels };
}

interface Chunks {
  readonly header: PngHeader;
  readonly data: Uint8Array;
}

/**
 * 走一遍块表，取出 IHDR 与拼起来的 IDAT。
 *
 * **IDAT 允许被切成任意多块**，中间还可能夹着别的块——按"第一块就是全部"去读，
 * 遇到大图必然截断，而截断的表现是图的下半截变成噪声。
 */
function chunksOf(bytes: Uint8Array): Chunks | undefined {
  let header: PngHeader | undefined;
  const parts: Uint8Array[] = [];
  let at = SIGNATURE.length;
  while (at + 8 <= bytes.length) {
    const length = readU32(bytes, at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (body.length < length) {
      return undefined;
    }
    if (type === 'IHDR') {
      header = headerOf(body);
      if (header === undefined) {
        return undefined;
      }
    }
    if (type === 'IDAT') {
      parts.push(body);
    }
    if (type === 'IEND') {
      break;
    }
    at += 12 + length;
  }
  if (header === undefined || parts.length === 0) {
    return undefined;
  }
  return { header, data: Uint8Array.from(parts.flatMap((part) => [...part])) };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  return pb <= pc ? b : c;
}

/** 一行的预测子：五种滤波器的差别全在这一个函数里。 */
function predict(filter: number, left: number, up: number, upLeft: number): number {
  if (filter === 1) {
    return left;
  }
  if (filter === 2) {
    return up;
  }
  if (filter === 3) {
    return (left + up) >> 1;
  }
  return filter === 4 ? paeth(left, up, upLeft) : 0;
}

/**
 * 逐行还原滤波。**必须整幅走一遍**：滤波器引用上一行，跳采样省不掉这一步。
 */
function unfilter(raw: Uint8Array, header: PngHeader): Uint8Array | undefined {
  const { width, height, channels } = header;
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) {
    return undefined;
  }
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    for (let index = 0; index < stride; index += 1) {
      const left = index >= channels ? (out[to + index - channels] ?? 0) : 0;
      const up = y > 0 ? (out[to - stride + index] ?? 0) : 0;
      const upLeft = y > 0 && index >= channels ? (out[to - stride + index - channels] ?? 0) : 0;
      out[to + index] = ((raw[from + index] ?? 0) + predict(filter, left, up, upLeft)) & 0xff;
    }
  }
  return out;
}

/** 采样 → RGBA。灰度铺满三个通道，缺席的 alpha 补成不透明。 */
function toRgba(samples: Uint8Array, header: PngHeader): Uint8Array {
  const { width, height, channels } = header;
  if (channels === 4) {
    return samples;
  }
  const pixels = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const from = index * channels;
    const gray = channels <= 2;
    pixels[index * 4] = samples[from] ?? 0;
    pixels[index * 4 + 1] = gray ? (samples[from] ?? 0) : (samples[from + 1] ?? 0);
    pixels[index * 4 + 2] = gray ? (samples[from] ?? 0) : (samples[from + 2] ?? 0);
    pixels[index * 4 + 3] = channels === 2 ? (samples[from + 1] ?? 0) : 255;
  }
  return pixels;
}

/** 解一张 PNG。**认不出就答 `undefined`**，不抛异常：这条路上"做不了"是常态。 */
export function decodePng(bytes: Uint8Array): RasterImage | undefined {
  if (bytes.length < SIGNATURE.length || !hasSignature(bytes)) {
    return undefined;
  }
  const chunks = chunksOf(bytes);
  if (chunks === undefined) {
    return undefined;
  }
  let raw: Uint8Array;
  try {
    raw = new Uint8Array(inflateSync(chunks.data));
  } catch {
    return undefined;
  }
  const samples = unfilter(raw, chunks.header);
  if (samples === undefined) {
    return undefined;
  }
  const { width, height } = chunks.header;
  return { width, height, pixels: toRgba(samples, chunks.header) };
}

/**
 * 缩到长边不超过 `maxEdge`。**取区块平均，不是丢采样**——丢采样把一张截图上的
 * 一像素细线随机地保留或抹掉，同一份内容每次看见的都不一样。
 *
 * 已经在上限之内时**原样返回同一个对象**：重采样一遍只会白掉一点精度。
 */
export function resizeRaster(image: RasterImage, maxEdge: number): RasterImage {
  const longest = Math.max(image.width, image.height);
  if (longest <= maxEdge) {
    return image;
  }
  const scale = maxEdge / longest;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const top = Math.floor((y * image.height) / height);
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * image.height) / height));
    for (let x = 0; x < width; x += 1) {
      const left = Math.floor((x * image.width) / width);
      const right = Math.max(left + 1, Math.floor(((x + 1) * image.width) / width));
      const sums = [0, 0, 0, 0];
      for (let sy = top; sy < bottom; sy += 1) {
        for (let sx = left; sx < right; sx += 1) {
          const from = (sy * image.width + sx) * 4;
          for (let channel = 0; channel < 4; channel += 1) {
            sums[channel] = (sums[channel] ?? 0) + (image.pixels[from + channel] ?? 0);
          }
        }
      }
      const count = (bottom - top) * (right - left);
      for (let channel = 0; channel < 4; channel += 1) {
        pixels[(y * width + x) * 4 + channel] = Math.floor((sums[channel] ?? 0) / count);
      }
    }
  }
  return { width, height, pixels };
}

/** 一行选哪个滤波器：在 None / Sub / Up 里取绝对值和最小的那个。 */
function filterRow(row: Uint8Array, prior: Uint8Array | undefined, out: Uint8Array): number {
  const candidates = [0, 1, 2];
  let best = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const filter of candidates) {
    let score = 0;
    for (let index = 0; index < row.length; index += 1) {
      const left = index >= 4 ? (row[index - 4] ?? 0) : 0;
      const up = prior?.[index] ?? 0;
      const value = ((row[index] ?? 0) - predict(filter, left, up, 0)) & 0xff;
      score += value < 128 ? value : 256 - value;
    }
    if (score < bestScore) {
      bestScore = score;
      best = filter;
    }
  }
  for (let index = 0; index < row.length; index += 1) {
    const left = index >= 4 ? (row[index - 4] ?? 0) : 0;
    const up = prior?.[index] ?? 0;
    out[index] = ((row[index] ?? 0) - predict(best, left, up, 0)) & 0xff;
  }
  return best;
}

function chunkOf(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  writeU32(out, 0, body.length);
  for (let index = 0; index < 4; index += 1) {
    out[4 + index] = type.charCodeAt(index);
  }
  out.set(body, 8);
  writeU32(out, 8 + body.length, crc32(Buffer.from(out.subarray(4, 8 + body.length))));
  return out;
}

/**
 * 编回一张 8 位 RGBA、非隔行的 PNG。
 *
 * `level` 缺省 9：缩略图小，压到最小划算；整页渲染图长边上千像素，9 级的时间成本
 * 远高于它省下的字节，调用方按需传低一档。
 */
export function encodePng(
  image: RasterImage,
  options: { readonly level?: number } = {},
): Uint8Array {
  const stride = image.width * 4;
  const raw = new Uint8Array(image.height * (stride + 1));
  for (let y = 0; y < image.height; y += 1) {
    const row = image.pixels.subarray(y * stride, (y + 1) * stride);
    const prior = y === 0 ? undefined : image.pixels.subarray((y - 1) * stride, y * stride);
    const out = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    raw[y * (stride + 1)] = filterRow(row, prior, out);
  }
  const ihdr = new Uint8Array(13);
  writeU32(ihdr, 0, image.width);
  writeU32(ihdr, 4, image.height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [
    SIGNATURE,
    chunkOf('IHDR', ihdr),
    chunkOf('IDAT', new Uint8Array(deflateSync(raw, { level: options.level ?? 9 }))),
    chunkOf('IEND', new Uint8Array(0)),
  ];
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/** 一整趟：解 → 缩 → 编。任何一步认不出，整趟答 `undefined`。 */
export function pngThumbnail(bytes: Uint8Array, maxEdge: number): Uint8Array | undefined {
  const image = decodePng(bytes);
  if (image === undefined) {
    return undefined;
  }
  return encodePng(resizeRaster(image, maxEdge));
}
