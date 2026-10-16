/**
 * 请求前按定位符取出历史里图像 `blob` 块的字节，交给传输层内联发出。
 *
 * 只在主模型接受图像输入时调用（`ToolContext.imageInput`）；纯文本端点收到图像分片会
 * 整体拒绝请求，那时一张表都不给，`blob` 块由请求装配照旧丢弃。
 *
 * 取不到的对象（被清理、读失败）**跳过而不抛**：少一张图的请求仍然是合法请求，
 * 一次读失败不该把整轮运行赔进去；文字结果还在，模型照样知道那里读过一张图。
 */
import type { InlineMedia } from '../model/types.js';
import type { ModelMessage } from '../session/types.js';
import type { BlobStore } from '../store/types.js';

function imageBlobsOf(messages: readonly ModelMessage[]): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const message of messages) {
    for (const block of message.content) {
      if (block.kind === 'blob' && block.mediaType?.startsWith('image/') === true) {
        found.set(block.locator, block.mediaType);
      }
    }
  }
  return found;
}

/**
 * 历史里每个图像定位符 → 字节（base64）。`cache` 跨步复用：同一张图在一次运行的每一步
 * 都要随历史重发，没必要每步重读一遍对象库。
 */
export async function resolveInlineMedia(
  messages: readonly ModelMessage[],
  blobs: BlobStore,
  cache: Map<string, InlineMedia> = new Map(),
): Promise<Readonly<Record<string, InlineMedia>>> {
  const media: Record<string, InlineMedia> = {};
  for (const [locator, mediaType] of imageBlobsOf(messages)) {
    let inline = cache.get(locator);
    if (inline === undefined) {
      try {
        inline = { mediaType, base64: Buffer.from(await blobs.get(locator)).toString('base64') };
      } catch {
        continue;
      }
      cache.set(locator, inline);
    }
    media[locator] = inline;
  }
  return media;
}
