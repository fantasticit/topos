/**
 * 请求前决定历史里哪些图内联进这次请求，并按定位符取出字节交给传输层。
 *
 * 三条规矩，都要能从「会话日志 + 配置」重建出同一个结果：
 *
 *  - **只在主模型收图时做**。在线由 `ToolContext.imageInput` 判；重放由日志里那次运行的
 *    `run.model.inputModalities` 判（`replayInlineMedia`），不看当前档案——档案改过之后
 *    重放出来的必须仍是当时发出去的那一份。
 *  - **总量有预算**：从最新的图往旧取，累计字节超出预算即停，更旧的图不内联（那条
 *    `tool.result` 的文字照常在）。图每一轮都随历史重发，不设总量，读过二十张图的会话
 *    每一步都背着它们。
 *  - **只内联文件头吻合、且不超单张上限的 PNG / JPEG / WebP**（`isInlinableImage`），
 *    工具结果与用户消息的图同一条判据。对象取不到（被清理、读失败）即跳过不抛：少一张
 *    图的请求仍然是合法请求。
 */
import type { InlineMedia } from '../model/types.js';
import { deriveMessages } from '../session/derive.js';
import type { ModelMessage, RunModelEvent, SessionEvent } from '../session/types.js';
import type { BlobStore, StoredRecord } from '../store/types.js';
import { isInlinableImage } from '../tools/image-read.js';

/** 缺省的历史图总字节预算。 */
export const DEFAULT_INLINE_IMAGE_BUDGET_BYTES = 16 * 1024 * 1024;

/** 取过的对象：能内联就是那份媒体与原始字节数，不能就是 `null`。 */
export type InlineMediaCache = Map<
  string,
  { readonly media: InlineMedia; readonly bytes: number } | null
>;

export interface InlineMediaOptions {
  readonly budgetBytes?: number | undefined;
  /** 跨步复用：同一张图在一次运行的每一步都要随历史重发，不必每步重读对象库。 */
  readonly cache?: InlineMediaCache | undefined;
}

/** 历史里的图像块，按「最新的在前」排，同一定位符只算最新那一次。 */
function imageBlobsNewestFirst(messages: readonly ModelMessage[]): readonly [string, string][] {
  const seen = new Map<string, string>();
  for (let m = messages.length - 1; m >= 0; m -= 1) {
    const content = messages[m]?.content ?? [];
    for (let b = content.length - 1; b >= 0; b -= 1) {
      const block = content[b];
      if (block?.kind === 'blob' && block.mediaType?.startsWith('image/') === true) {
        if (!seen.has(block.locator)) {
          seen.set(block.locator, block.mediaType);
        }
      }
    }
  }
  return [...seen.entries()];
}

/** 最新一条用户消息的附件先占预算，随后才取历史与本轮工具结果。 */
function prioritizedImages(messages: readonly ModelMessage[]): ReadonlyMap<string, string> {
  const newest = imageBlobsNewestFirst(messages);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === 'user') {
      return new Map([...imageBlobsNewestFirst([message]), ...newest]);
    }
  }
  return new Map(newest);
}

async function load(
  locator: string,
  mediaType: string,
  blobs: BlobStore,
  cache: InlineMediaCache,
): Promise<{ readonly media: InlineMedia; readonly bytes: number } | null> {
  const cached = cache.get(locator);
  if (cached !== undefined) {
    return cached;
  }
  let loaded: { readonly media: InlineMedia; readonly bytes: number } | null = null;
  try {
    const bytes = await blobs.get(locator);
    if (isInlinableImage(bytes, mediaType)) {
      loaded = {
        media: { mediaType, base64: Buffer.from(bytes).toString('base64') },
        bytes: bytes.byteLength,
      };
    }
  } catch {
    loaded = null;
  }
  cache.set(locator, loaded);
  return loaded;
}

/** 历史 → 这次请求内联哪些图（定位符 → 字节）。 */
export async function resolveInlineMedia(
  messages: readonly ModelMessage[],
  blobs: BlobStore,
  options: InlineMediaOptions = {},
): Promise<Readonly<Record<string, InlineMedia>>> {
  const budget = options.budgetBytes ?? DEFAULT_INLINE_IMAGE_BUDGET_BYTES;
  const cache = options.cache ?? new Map();
  const media: Record<string, InlineMedia> = {};
  let used = 0;
  for (const [locator, mediaType] of prioritizedImages(messages)) {
    const loaded = await load(locator, mediaType, blobs, cache);
    if (loaded === null) {
      continue;
    }
    if (used + loaded.bytes > budget) {
      break;
    }
    used += loaded.bytes;
    media[locator] = loaded.media;
  }
  return media;
}

/** 截止 `throughSeq` 的最后一条 `run.model`：那就是这段历史所属运行的模型记录。 */
function runModelAt(
  records: readonly StoredRecord<SessionEvent>[],
  throughSeq: number,
): RunModelEvent | undefined {
  let found: RunModelEvent | undefined;
  for (const record of records) {
    if (record.seq <= throughSeq && record.value.type === 'run.model') {
      found = record.value;
    }
  }
  return found;
}

/**
 * 重放：按日志重建「截止 `throughSeq` 的那次请求」的历史与内联媒体。收不收图看日志里
 * 那次运行的 `run.model.inputModalities`，不看当前档案。
 */
export async function replayInlineMedia(
  sessionId: string,
  records: readonly StoredRecord<SessionEvent>[],
  throughSeq: number,
  blobs: BlobStore,
  options: InlineMediaOptions = {},
): Promise<{
  readonly messages: readonly ModelMessage[];
  readonly inlineMedia: Readonly<Record<string, InlineMedia>> | undefined;
}> {
  const messages = deriveMessages(
    sessionId,
    records.filter((record) => record.seq <= throughSeq),
  ).messages;
  if (runModelAt(records, throughSeq)?.inputModalities?.includes('image') !== true) {
    return { messages, inlineMedia: undefined };
  }
  const media = await resolveInlineMedia(messages, blobs, options);
  return { messages, inlineMedia: Object.keys(media).length === 0 ? undefined : media };
}
