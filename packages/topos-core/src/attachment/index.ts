/**
 * 多模态附件（P8 `topos-memory-plugins` §5）：**存定位符不存内容**。
 *
 * 一张图带着字节进历史，此后每一轮请求都要重传它——十轮对话就是十份同样的字节，
 * 而它们对模型的价值只有第一份。因此历史里只放定位符，字节按需经接缝取；
 * **展开成端点要的形态（base64 / URL）是端点适配层的事**，不是这里，也不是投影层。
 */
export {
  ATTACHMENT_ERROR_CODES,
  AttachmentError,
  type AttachmentErrorCode,
  type AttachmentRef,
  type AttachmentStore,
} from './types.js';

export {
  createAttachmentStore,
  toMessageAttachment,
  type AttachmentStoreOptions,
} from './store.js';
