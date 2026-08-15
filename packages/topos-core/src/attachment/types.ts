/**
 * 多模态附件：**存定位符不存内容**。
 *
 * 这一条决定了整个模块只有几十行：一张图进入历史后若带着字节，此后**每一轮**请求都要
 * 重传它——十轮对话就是十份同样的字节，而它们对模型的价值只有第一份。
 *
 * 因此历史里只放定位符（`MessageAttachment` / `BlobBlock` P1 就是这么定的），
 * 字节按需经接缝取。**运行时不替端点决定何时展开**：不同端点对多模态的要求不同
 * （有的收 base64、有的收 URL、有的根本不收），在历史层展开等于替所有端点做了一个
 * 只对其中一家正确的决定。
 */
import type { BlobLocator } from '../store/types.js';

/** 一份附件的元数据。**不含字节**——那正是本模块存在的理由。 */
export interface AttachmentRef {
  readonly locator: BlobLocator;
  readonly mediaType?: string | undefined;
  readonly bytes: number;
  /** 原始文件名，只作呈现。**不可用于定位**：路径会变，定位符不会。 */
  readonly name?: string | undefined;
}

/**
 * 附件接缝：把字节存进去、按定位符取回来。
 *
 * 建在 `BlobStore` 之上而不是另起一套存储：内容寻址、不可变、跨会话去重这三条
 * 附件全都要，而那正是 `BlobStore` 的定义。
 */
export interface AttachmentStore {
  /** 存入并返回引用。同样的字节存两次得到同一个定位符（内容寻址）。 */
  put(content: Uint8Array, meta?: { mediaType?: string; name?: string }): Promise<AttachmentRef>;
  /** 按定位符取回**逐字节一致**的内容。 */
  get(locator: BlobLocator): Promise<Uint8Array>;
  /** 只问元数据，不取字节。呈现层需要它来画一行"图片 · 240 KB"。 */
  stat(locator: BlobLocator): Promise<AttachmentRef | undefined>;
}

export const ATTACHMENT_ERROR_CODES = ['attachment-not-found', 'invalid-input'] as const;
export type AttachmentErrorCode = (typeof ATTACHMENT_ERROR_CODES)[number];

export class AttachmentError extends Error {
  readonly code: AttachmentErrorCode;

  constructor(code: AttachmentErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AttachmentError';
    this.code = code;
  }
}
