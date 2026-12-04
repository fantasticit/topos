import { DEFAULT_UPLOADS_DIRNAME } from '@topos/core/protocol';

import { parseMentions, serializeMention, type Mention } from '@/shared/lib/mention.js';

const UPLOAD_PREFIX = `${DEFAULT_UPLOADS_DIRNAME}/`;
const IMAGE_EXTENSION = /\.(?:png|jpe?g|webp|gif|bmp|svg|heic|heif|avif|tiff?|ico|apng)$/iu;

export function imageAttachmentPaths(attachments: readonly Mention[]): readonly string[] {
  return attachments
    .filter((attachment) => isAttachment(attachment) && IMAGE_EXTENSION.test(attachment.id))
    .map((attachment) => attachment.id);
}

export function isAttachment(mention: Mention): boolean {
  if (mention.kind !== 'file' || !mention.id.startsWith(UPLOAD_PREFIX)) {
    return false;
  }
  return mention.id
    .slice(UPLOAD_PREFIX.length)
    .split('/')
    .every((part) => !['', '.', '..'].includes(part) && !part.includes('\\'));
}

/** 只在展示时拆出附件。会话正文继续存原有文件引用，旧消息也可回放。 */
export function splitAttachments(text: string): { body: string; attachments: readonly Mention[] } {
  const attachments = new Map<string, Mention>();
  const lines = text.split('\n').flatMap((line) => {
    const spans = parseMentions(line).filter(({ mention }) => isAttachment(mention));
    if (spans.length === 0) {
      return [line];
    }
    let body = '';
    let cursor = 0;
    for (const { mention, start, end } of spans) {
      if (!attachments.has(mention.id)) {
        attachments.set(mention.id, mention);
      }
      body += line.slice(cursor, start);
      cursor = end;
    }
    body += line.slice(cursor);
    return body.trim() === '' ? [] : [body];
  });
  return { body: lines.join('\n'), attachments: [...attachments.values()] };
}

/**
 * 新草稿把附件集中序列化在末行。旧消息里的行内引用仍交给编辑器，
 * 避免召回后重发时改变句子的含义。
 */
export function splitDraftAttachments(text: string): ReturnType<typeof splitAttachments> {
  const lastBreak = text.lastIndexOf('\n');
  const lastLine = splitAttachments(text.slice(lastBreak + 1));
  if (lastLine.body !== '' || lastLine.attachments.length === 0) {
    return { body: text, attachments: [] };
  }
  return {
    body: lastBreak === -1 ? '' : text.slice(0, lastBreak),
    attachments: lastLine.attachments,
  };
}

export function draftImageAttachmentPaths(text: string): readonly string[] {
  return imageAttachmentPaths(splitDraftAttachments(text).attachments);
}

export function appendAttachments(body: string, attachments: readonly Mention[]): string {
  return [body, attachments.map(serializeMention).join(' ')].filter(Boolean).join('\n');
}
