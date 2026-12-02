import type { SessionEvent } from '@topos/core';
import {
  conversationContextInstruction,
  visibleMessages,
  type ContextDeliveryMode,
} from './conversation-context.js';

export type SessionContinuity = 'fresh' | 'resumed' | 'unknown';
export interface ContextDeliveryState {
  readonly invalidated?: boolean;
  readonly generation: number;
  readonly delivered: readonly string[];
  readonly throughSeq: number;
  readonly providerSessionId?: string;
}
export interface ContextPacket {
  readonly prompt: string;
  readonly generation: number;
  readonly mode: ContextDeliveryMode;
  readonly messageIds: readonly string[];
  readonly completeIds: readonly string[];
  readonly omittedIds: readonly string[];
  readonly truncatedIds: readonly string[];
  readonly throughSeq: number;
  readonly characters: number;
  readonly bytes: number;
}
export interface ConversationRecord {
  readonly seq: number;
  readonly value: SessionEvent;
}

/** 每个派生消息有独立标识；一份外部结果中的用户输入与回复不会共用一个游标位。 */
export function conversationMessages(
  records: readonly ConversationRecord[],
  assistantAuthor?: string,
) {
  return records.flatMap(({ seq, value }) =>
    visibleMessages(value, assistantAuthor).map((message, index) => ({
      ...message,
      id: `${seq}:${index}`,
      seq,
    })),
  );
}

/** 省略与截断从不算完整投递；恢复未知时弃用旧代游标，按公开原文重建。 */
export function buildContextPacket(
  records: readonly ConversationRecord[],
  instruction: string,
  state: ContextDeliveryState | undefined,
  continuity: SessionContinuity,
  limit = 32 * 1024,
  assistantAuthor?: string,
): ContextPacket {
  const incremental = continuity === 'resumed' && state !== undefined && !state.invalidated;
  const generation = incremental ? state.generation : (state?.generation ?? 0) + 1;
  const delivered = new Set(incremental ? state.delivered : []);
  const all = conversationMessages(records, assistantAuthor);
  const candidates = all.filter((message) => !delivered.has(message.id));
  const selected: ReturnType<typeof conversationMessages> = [];
  const completeIds: string[] = [];
  const truncatedIds: string[] = [];
  let length = 2;
  for (const message of [...candidates].reverse()) {
    if (selected.length >= 80) {
      break;
    }
    const shortened = message.text.length > 8192;
    const bounded = shortened
      ? {
          ...message,
          text: `${message.text.slice(0, 4096)}\n[…]\n${message.text.slice(-4096)}`,
          omittedCharacters: message.text.length - 8192,
        }
      : message;
    const size = JSON.stringify(bounded).length + 1;
    if (length + size > limit) {
      continue;
    }
    selected.unshift(bounded);
    length += size;
    if (shortened) {
      truncatedIds.push(message.id);
    } else {
      completeIds.push(message.id);
    }
  }
  const messageIds = selected.map((message) => message.id);
  const included = new Set(messageIds);
  const omittedIds = candidates
    .filter((message) => !included.has(message.id))
    .map((message) => message.id);
  const full = new Set([...delivered, ...completeIds]);
  const firstGap = all.find((message) => !full.has(message.id));
  const throughSeq = firstGap ? firstGap.seq - 1 : (records.at(-1)?.seq ?? 0);
  const mode: ContextDeliveryMode = incremental ? 'incremental' : 'rebuild';
  const prompt =
    all.length === 0
      ? instruction
      : `${conversationContextInstruction(mode)}\n${JSON.stringify({
          messages: selected,
          omittedMessages: omittedIds.length,
          instruction,
        })}`;
  return {
    prompt,
    generation,
    mode,
    messageIds,
    completeIds: completeIds.reverse(),
    omittedIds,
    truncatedIds,
    throughSeq,
    characters: prompt.length,
    bytes: Buffer.byteLength(prompt, 'utf8'),
  };
}
