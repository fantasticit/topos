/**
 * **会话工具访问的图像结果。**
 *
 * 平台循环里，工具标了 `modelVisible` 的图像附件由循环按定位符取字节、随下一次模型请求内联
 * （`@topos/core` 的 `loop/inline-media.ts`）。会话执行方的模型不在平台循环里，于是在结局上
 * 按同一条判据取出来交给认领者：只取模型可见的图像附件，只交文件头吻合、且不超单张上限的那几张
 * （`isInlinableImage`）。对象取不到、超限的跳过不抛——少一张图的结局仍是合法结局，工具自己的
 * 正文照旧交还。
 */
import { isInlinableImage, type BlobStore, type ToolResult } from '@topos/core';
import type { PluginSessionToolImage } from '@topos/plugin-node-api';

export async function sessionToolImagesOf(
  result: ToolResult,
  blobs: BlobStore,
): Promise<readonly PluginSessionToolImage[]> {
  const images: PluginSessionToolImage[] = [];
  for (const attachment of result.attachments ?? []) {
    if (attachment.modelVisible !== true || !attachment.mediaType.startsWith('image/')) {
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = await blobs.get(attachment.locator);
    } catch {
      continue;
    }
    if (isInlinableImage(bytes, attachment.mediaType)) {
      images.push(
        Object.freeze({
          mediaType: attachment.mediaType,
          base64: Buffer.from(bytes).toString('base64'),
        }),
      );
    }
  }
  return Object.freeze(images);
}
