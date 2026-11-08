import { DEFAULT_UPLOADS_DIRNAME } from '@topos/core/protocol';

import { parseMentions, serializeMention, type Mention } from '@/shared/lib/mention.js';

const UPLOAD_PREFIX = `${DEFAULT_UPLOADS_DIRNAME}/`;

export function isAttachment(mention: Mention): boolean {
  if (mention.kind !== 'file' || !mention.id.startsWith(UPLOAD_PREFIX)) {
    return false;
  }
  return mention.id
    .slice(UPLOAD_PREFIX.length)
    .split('/')
    .every((part) => part !== '' && part !== '.' && part !== '..' && !part.includes('\\'));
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

export function appendAttachments(body: string, attachments: readonly Mention[]): string {
  return [body, attachments.map(serializeMention).join(' ')].filter(Boolean).join('\n');
}
