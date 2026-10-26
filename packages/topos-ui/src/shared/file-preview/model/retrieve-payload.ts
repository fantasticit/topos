import type { FileThumbnail } from '../../../platform/host/contracts/file-thumbnail.js';
import type { RetrievedPayload } from './file-preview.js';

/**
 * 取回内容与缩略图的两个通用解码器（硬切 C3c 自 App 迁入，插件界面同用）。
 * 内容里带的 HTML 预览凭据只在调用方给了预览源时才翻成地址。
 */
export function retrievePayloadOf(
  value: unknown,
  previewOrigin?: string | undefined,
): RetrievedPayload | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const item = value as {
    mediaType?: unknown;
    bytes?: unknown;
    name?: unknown;
    htmlPreviewToken?: unknown;
    mediaPreviewToken?: unknown;
    previewFailed?: unknown;
  };
  if (typeof item.mediaType !== 'string' || typeof item.bytes !== 'string') {
    return undefined;
  }
  return {
    mediaType: item.mediaType,
    bytes: item.bytes,
    ...(typeof item.name === 'string' ? { name: item.name } : {}),
    ...(item.previewFailed === true ? { previewFailed: true } : {}),
    ...(typeof item.htmlPreviewToken === 'string' && previewOrigin !== undefined
      ? {
          htmlPreviewUrl: `${previewOrigin}/html-preview/${encodeURIComponent(item.htmlPreviewToken)}`,
        }
      : {}),
    ...(typeof item.mediaPreviewToken === 'string' && previewOrigin !== undefined
      ? {
          mediaPreviewUrl: `${previewOrigin}/media-preview/${encodeURIComponent(item.mediaPreviewToken)}`,
        }
      : {}),
  };
}

/**
 * 缩略图答复。**认不出就当"这套装配没接"**，不当失败：界面据此退回内嵌文件行。
 */
export function thumbnailPayloadOf(value: unknown): FileThumbnail {
  if (typeof value !== 'object' || value === null) {
    return { state: 'none' };
  }
  const item = value as { state?: unknown; mediaType?: unknown; bytes?: unknown };
  if (
    item.state === 'ready' &&
    typeof item.mediaType === 'string' &&
    typeof item.bytes === 'string'
  ) {
    return { state: 'ready', mediaType: item.mediaType, bytes: item.bytes };
  }
  return item.state === 'unavailable' ? { state: 'unavailable' } : { state: 'none' };
}
