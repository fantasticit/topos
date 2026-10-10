import { parseMentions, type Mention } from './mention.js';

/**
 * **这一句的收件人**：草稿开头那一条 Agent 提及（选自作为收件人登记的 `@` 来源）。平台只认位置，
 * 不认它是谁。
 */
export function recipientOf(text: string): Mention | undefined {
  const first = parseMentions(text)[0];
  return first?.mention.kind === 'agent' && text.slice(0, first.start).trim() === ''
    ? first.mention
    : undefined;
}

export function recipientBody(text: string): string {
  const first = parseMentions(text)[0];
  return recipientOf(text) === undefined ? text : text.slice(first!.end).trim();
}

export function recipientBlockedReason(reason: string | undefined, recipient: Mention | undefined) {
  return recipient === undefined ? reason : undefined;
}
