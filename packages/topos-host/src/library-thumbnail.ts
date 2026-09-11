/**
 * `library.thumbnail`：**转录里那张缩略图的取件口**。
 *
 * 与 `library.retrieve` 分成两条方法，理由是量级：那一条回的是整份原件（现场那张
 * 1.9 MB 的截图），这一条回的是一张几十 KB 的派生图。合成一条"带参数的方法"等于让
 * 这个量级差取决于一个可选参数——而忘了传的那一方看不出任何异常，只会觉得慢。
 *
 * **三档结果，谁也不许冒充谁：**
 *
 * | 状态          | 含义                             | 界面据此做什么                 |
 * | ------------- | -------------------------------- | ------------------------------ |
 * | `ready`       | 有缩略图                         | 直接画出来                     |
 * | `unavailable` | 接了提供方，但这一张出不来       | 占位：说得出多大、指得出下一步 |
 * | `none`        | **这套装配就没接**图片提供方     | 退回内嵌文件行                 |
 *
 * 后两档合成一档，运维就无从判断该去接一个提供方还是去修一个已经接上的——这正是
 * `PREVIEW_DEGRADE_REASONS` 分成三档的同一条理由，这里只是把它翻译到界面这一侧。
 */
import type { BlobStore, PreviewSeam } from '@topos/core';
import type { ArtifactLibrary } from '@topos/plugin-artifact';

import { sniffImageMediaType } from './image-preview.js';
import { lookupAvailableArtifact } from './library-rpc.js';

export type ArtifactThumbnail =
  | { readonly state: 'ready'; readonly mediaType: string; readonly bytes: string }
  | { readonly state: 'unavailable' }
  | { readonly state: 'none' };

const NONE: ArtifactThumbnail = { state: 'none' };
const UNAVAILABLE: ArtifactThumbnail = { state: 'unavailable' };

export async function thumbnailArtifact(
  library: ArtifactLibrary,
  id: string,
  preview?: PreviewSeam | undefined,
  blobs?: Pick<BlobStore, 'get'> | undefined,
): Promise<ArtifactThumbnail> {
  /*
   * **先问在不在，再问有没有缩略图。** 反过来的话，一件已经被清理的产物在没接提供方的
   * 装配上会答"没有这一档"，界面于是画一行看着正常的文件行——而那份内容其实已经没了。
   */
  const lookup = await lookupAvailableArtifact(library, id);
  if (preview === undefined || blobs === undefined) {
    return NONE;
  }
  const artifact = lookup.entry.artifact;
  const outcome = await preview.preview(artifact);
  const locator = outcome.preview?.thumbnail;
  if (locator === undefined) {
    return outcome.degraded === 'no-provider' ? NONE : UNAVAILABLE;
  }
  let bytes: Uint8Array;
  try {
    bytes = await blobs.get(locator);
  } catch {
    // 派生内容是可选缓存，它丢了不该把这次取件打成故障：原件仍在，放大那一档照常。
    return UNAVAILABLE;
  }
  const mediaType = sniffImageMediaType(bytes, artifact.name);
  if (mediaType === undefined) {
    // 说不出是什么图就别回内容：拼出来的 `data:` URL 是一张永远画不出来的图。
    return UNAVAILABLE;
  }
  return { state: 'ready', mediaType, bytes: Buffer.from(bytes).toString('base64') };
}
