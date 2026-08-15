/**
 * 附件接缝的实现：**字节交给 `BlobStore`，元数据落一份边车文档**。
 *
 * 为什么要边车：`BlobStore` 是内容寻址的，`stat` 只答得出"有多大"。而呈现层要画的
 * 那行是"图片 · 240 KB"——没有媒体类型就说不出"图片"两个字。把媒体类型现推出来
 * （嗅探魔数）是另一条路，本实现**刻意不走**：嗅探会猜错，猜错之后错误的类型会
 * 跟着定位符流到端点侧，而那里再也没有信息能纠正它。**类型由引入附件的一方给**，
 * 它才是唯一知道这坨字节从哪来的人。
 *
 * 三条语义值得写下来，因为它们不是随手定的：
 *
 *  - **元数据不是内容的属性**。内容寻址意味着同一段字节跨会话共用一个定位符，
 *    而文件名随处会变。因此边车按**字段**合并：本次调用给了哪个字段就更新哪个，
 *    没给的保持原样——`put(bytes)` 不带元数据时绝不会把别人存过的媒体类型抹掉。
 *  - **`stat` 永不取字节**。它只做 `blobs.stat` + 读边车，两者都与附件大小无关。
 *    一张 200 MB 的视频要显示大小时把它读进内存，是这个模块存在的意义的反面。
 *  - **边车损坏显式报错**，不退化成"这份附件没有元数据"。退化会把一次数据损坏
 *    变成一个"图标怎么不显示了"的玄学问题，而且永远查不到。
 *
 * 本模块**不做**的事同样是决定：不限制附件大小（该由入口按端点能力定，
 * 在这里定等于替所有端点做决定），不把字节展开成 base64（同理，见 `types.ts`），
 * 不参与保留策略（内容寻址下同一份字节可能被多处引用，谁能删只有引用图说了算）。
 */
import type { MessageAttachment } from '../session/types.js';
import type { BlobLocator, BlobStore, DocKey, DocStore } from '../store/types.js';
import { StoreError } from '../store/types.js';

import { AttachmentError, type AttachmentRef, type AttachmentStore } from './types.js';

export interface AttachmentStoreOptions {
  /** 字节落在哪。内容寻址、不可变、跨会话去重三条都由它提供。 */
  readonly blobs: BlobStore;
  /** 元数据边车落在哪。缺它就只剩字节数，呈现层说不出"这是张图"。 */
  readonly docs: DocStore;
  /** 边车文档的命名空间，缺省 `attachments`。 */
  readonly namespace?: string;
}

/** 边车文档的内容。**只有呈现用的字段**——定位与大小是 `BlobStore` 的事。 */
interface AttachmentMeta {
  readonly mediaType?: string;
  readonly name?: string;
}

const DEFAULT_NAMESPACE = 'attachments';

/** 把存储层的错误翻译成附件层的错误：调用方不该为了分流去 catch 别的模块的异常。 */
function translate(cause: unknown, locator: BlobLocator): never {
  if (cause instanceof StoreError) {
    if (cause.code === 'BLOB_NOT_FOUND') {
      throw new AttachmentError(
        'attachment-not-found',
        `附件不存在：定位符 ${locator} 在对象库里没有对应内容。`,
        { cause },
      );
    }
    if (cause.code === 'INVALID_LOCATOR' || cause.code === 'INVALID_DOC_KEY') {
      throw new AttachmentError('invalid-input', `附件定位符不合法：${JSON.stringify(locator)}。`, {
        cause,
      });
    }
  }
  throw cause;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 边车解析：形状不对就是损坏，不是"没有元数据"。 */
function parseMeta(raw: string, locator: BlobLocator): AttachmentMeta {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new AttachmentError('invalid-input', `附件 ${locator} 的元数据不是合法 JSON。`, {
      cause,
    });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AttachmentError('invalid-input', `附件 ${locator} 的元数据不是对象。`);
  }
  const record = parsed as Record<string, unknown>;
  const mediaType = optionalString(record['mediaType']);
  const name = optionalString(record['name']);
  return {
    ...(mediaType === undefined ? {} : { mediaType }),
    ...(name === undefined ? {} : { name }),
  };
}

function mergeMeta(existing: AttachmentMeta, incoming: AttachmentMeta | undefined): AttachmentMeta {
  const mediaType = optionalString(incoming?.mediaType) ?? existing.mediaType;
  const name = optionalString(incoming?.name) ?? existing.name;
  return {
    ...(mediaType === undefined ? {} : { mediaType }),
    ...(name === undefined ? {} : { name }),
  };
}

function sameMeta(left: AttachmentMeta, right: AttachmentMeta): boolean {
  return left.mediaType === right.mediaType && left.name === right.name;
}

function refOf(locator: BlobLocator, bytes: number, meta: AttachmentMeta): AttachmentRef {
  return { locator, bytes, ...meta };
}

/**
 * 把附件引用降成**进历史的那一份**：只有定位符与媒体类型。
 *
 * 字节数与文件名刻意丢掉——它们是呈现层的事，随定位符 `stat` 一下就有；
 * 写进历史则是每轮都要发给模型的常驻开销，换不来任何推理上的好处。
 */
export function toMessageAttachment(ref: AttachmentRef): MessageAttachment {
  return {
    locator: ref.locator,
    ...(ref.mediaType === undefined ? {} : { mediaType: ref.mediaType }),
  };
}

export function createAttachmentStore(options: AttachmentStoreOptions): AttachmentStore {
  const { blobs, docs } = options;
  const namespace = options.namespace ?? DEFAULT_NAMESPACE;
  const keyOf = (locator: BlobLocator): DocKey => `${namespace}/${locator}.json`;

  const readMeta = async (locator: BlobLocator): Promise<AttachmentMeta> => {
    const raw = await docs
      .read(keyOf(locator))
      .catch((cause: unknown) => translate(cause, locator));
    return raw === null ? {} : parseMeta(raw, locator);
  };

  return {
    async put(content: Uint8Array, meta): Promise<AttachmentRef> {
      if (!(content instanceof Uint8Array)) {
        // 类型挡不住协议帧与 JS 侧的调用方，而把一坨非字节写进内容寻址存储，
        // 得到的定位符指向的是垃圾——错在此刻发现，比在回读时发现便宜得多。
        throw new AttachmentError('invalid-input', '附件内容必须是字节（Uint8Array）。');
      }
      const stored = await blobs.put(content);
      const existing = await readMeta(stored.locator);
      const merged = mergeMeta(existing, meta);
      if (!sameMeta(existing, merged)) {
        await docs.write(keyOf(stored.locator), JSON.stringify(merged));
      }
      return refOf(stored.locator, stored.bytes, merged);
    },

    async get(locator: BlobLocator): Promise<Uint8Array> {
      return blobs.get(locator).catch((cause: unknown) => translate(cause, locator));
    },

    async stat(locator: BlobLocator): Promise<AttachmentRef | undefined> {
      const found = await blobs.stat(locator).catch((cause: unknown) => translate(cause, locator));
      if (found === undefined) {
        return undefined;
      }
      return refOf(found.locator, found.bytes, await readMeta(locator));
    },
  };
}
