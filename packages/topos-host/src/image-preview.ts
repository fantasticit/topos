/**
 * 图片缩略图提供方：`preview.seam` 上此前**没有任何一个提供方认识图片**。
 *
 * 接缝与 `ArtifactPreview.thumbnail` 早就在（`@topos/core` 的 `preview/types.ts`），
 * `artifact.published` 也早就能把它带上线——缺的一直只是提供方。缺的后果是：转录里
 * 一张图要么点开才看得到，要么把 1.9 MB 的原图整份搬进 webview 由 CSS 缩下来。
 *
 * ## 三档处置，判据只有"多大"与"是不是 PNG"
 *
 * | 情形                        | 处置                                     |
 * | --------------------------- | ---------------------------------------- |
 * | ≤ {@link THUMBNAIL_PASSTHROUGH_BYTES} | **原件就是缩略图**：不读、不重编码，定位符原样交回 |
 * | PNG 且未超读取上限          | 解码 → 缩到长边 {@link THUMBNAIL_MAX_EDGE} → 重编码，写回对象库 |
 * | 其余（大 JPEG / WebP 等）   | **答不出缩略图**——降级，不是错误           |
 *
 * 第三档是**明知的口子**：JPEG 的 DCT 解码不是几十行能写对的东西，而引一棵原生依赖
 * 会把桌面端的交叉编译打成"装得上、起不来"的包。界面在这一档退回一句说得出大小、
 * 指得出下一步的占位，而不是画一个打不开的图片框。
 *
 * **本模块不认识界面**：它只产出定位符，转成本端可用形式是宿主 RPC 的职责（D9）。
 */
import type { ArtifactPreview, PreviewInput, PreviewProvider } from '@topos/core';

import { decodePng, encodePng, resizeRaster } from './png-thumbnail.js';

/**
 * 缩略图长边上限。
 *
 * 转录列在桌面上宽约 720 CSS 像素，四张图排 2×2 时一格约 350 像素；按 1.5 倍设备像素
 * 比取整到 480。**再大买不到看得见的清晰度，只买到字节**。
 */
export const THUMBNAIL_MAX_EDGE = 480;

/**
 * 小到这个数以内就原样用原件。
 *
 * 256 KiB 是拿"一屏十几张"反推的：十张也就 2.5 MB 上下，而现场那四张原图是 7.6 MB。
 * 低于它的图重编码一遍省不下多少，却要把整份内容读进内存、解一遍、再压一遍。
 */
export const THUMBNAIL_PASSTHROUGH_BYTES = 256 * 1024;

/** 超过这个数连内容都不读：一份几十兆的图读进来只为发现缩不动，是白花的钱。 */
export const THUMBNAIL_MAX_INPUT_BYTES = 24 * 1024 * 1024;

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  apng: 'image/apng',
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
};

function extensionOf(name: string | undefined): string {
  const leaf = name?.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? '';
  const dot = leaf.lastIndexOf('.');
  return dot <= 0 ? '' : leaf.slice(dot + 1);
}

function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  return prefix.every((byte, index) => bytes[at + index] === byte);
}

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0));
}

/**
 * 这份字节到底是什么图。
 *
 * **签名优先、扩展名兜底，签名说了话就不许扩展名翻案**：一份被改名成 `.jpg` 的 PNG
 * 仍然是 PNG，而照着扩展名拼出来的 `data:` URL 会得到一张永远画不出来的图——
 * 这正是内嵌文件卡上修过的同一个毛病。两边都认不出就答 `undefined`，由调用方降级。
 */
export function sniffImageMediaType(bytes: Uint8Array, name?: string): string | undefined {
  if (startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10])) {
    return 'image/png';
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }
  if (startsWith(bytes, ascii('GIF8'))) {
    return 'image/gif';
  }
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) {
    return 'image/webp';
  }
  if (startsWith(bytes, ascii('BM'))) {
    return 'image/bmp';
  }
  return IMAGE_EXTENSIONS[extensionOf(name)];
}

function isImage(mediaType: string, name?: string): boolean {
  return (
    mediaType.split(';')[0]?.trim().toLowerCase().startsWith('image/') === true ||
    IMAGE_EXTENSIONS[extensionOf(name)] !== undefined
  );
}

/** 原件够小时它自己就是缩略图。**不读内容**——省掉的正是这条路上唯一贵的一步。 */
function passthrough(input: PreviewInput): ArtifactPreview {
  return { thumbnail: input.locator };
}

async function derive(input: PreviewInput): Promise<ArtifactPreview> {
  if (input.bytes > THUMBNAIL_MAX_INPUT_BYTES) {
    return {};
  }
  const source = await input.read();
  const image = decodePng(source);
  if (image === undefined) {
    // 认不出的编码不是故障：界面据此退到"说得出大小、指得出下一步"的那一档。
    return {};
  }
  const encoded = encodePng(resizeRaster(image, THUMBNAIL_MAX_EDGE));
  if (encoded.byteLength >= source.byteLength) {
    // 缩完反而更大（本来就很小的图）——那就别写第二份进对象库。
    return passthrough(input);
  }
  return { thumbnail: await input.write(encoded) };
}

/**
 * 造一个图片缩略图提供方。
 *
 * **按摘要缓存**：同一件产物在转录里可能被画很多遍（滚动、重连重放、历史回看），
 * 而摘要一样就是同一批字节。失败的那一次不进缓存——一次读不到对象库不该让这件产物
 * 永远没有缩略图。
 */
export function createImageThumbnailProvider(): PreviewProvider {
  const cache = new Map<string, Promise<ArtifactPreview>>();

  async function generate(input: PreviewInput): Promise<ArtifactPreview> {
    if (input.bytes <= THUMBNAIL_PASSTHROUGH_BYTES) {
      return passthrough(input);
    }
    const key = `image-thumbnail@1:${THUMBNAIL_MAX_EDGE}:${input.digest}`;
    const existing = cache.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const pending = derive(input);
    cache.set(key, pending);
    try {
      return await pending;
    } catch (error) {
      cache.delete(key);
      throw error;
    }
  }

  return { name: 'image-thumbnail@1', supports: isImage, generate };
}
