import { conversationMessages, type ConversationRecord } from './context-packet.js';

export interface ConversationReadRequest {
  readonly id?: string;
  readonly afterSeq?: number;
  readonly afterId?: string | undefined;
  readonly offset?: number;
}

/** 单条长消息可以按字符偏移补读，不能把正文硬上限当成全文已读。 */
export function readConversation(
  records: readonly ConversationRecord[],
  request: ConversationReadRequest,
) {
  const offset = request.offset ?? 0;
  const after = request.afterSeq ?? -1;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(after) || after < -1) {
    throw new Error('消息范围无效。');
  }
  const all = conversationMessages(records);
  const boundary = request.afterId
    ? all.findIndex((message) => message.id === request.afterId)
    : -1;
  if (request.afterId && boundary < 0) {
    throw new Error('当前对话中找不到分页位置。');
  }
  const messages = all
    .slice(boundary + 1)
    .filter((message) => (request.id ? message.id === request.id : message.seq > after))
    .slice(0, request.id ? 1 : 20);
  if (request.id && messages.length === 0) {
    throw new Error('当前对话中找不到这条消息。');
  }
  let budget = 32 * 1024;
  const result = [];
  for (const message of messages) {
    const start = request.id ? offset : 0;
    const text = message.text.slice(start, start + Math.min(8192, budget));
    if (!text && message.text.length) {
      break;
    }
    const nextOffset = start + text.length;
    result.push({ ...message, text, ...(nextOffset < message.text.length ? { nextOffset } : {}) });
    budget -= text.length;
    if (budget === 0) {
      break;
    }
  }
  return { messages: result, nextId: result.at(-1)?.id ?? request.afterId };
}
