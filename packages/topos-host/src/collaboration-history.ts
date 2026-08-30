import type { SessionEvent, StoredRecord } from '@topos/core';

import {
  COLLABORATION_INTENTS,
  type CollaborationIntent,
  type CollaborationMessage,
  type CollaborationParticipant,
} from './collaboration.js';

export const COLLABORATION_MESSAGE_EVENT = 'topos.collaboration.message';
export const COLLABORATION_DELIVERY_EVENT = 'topos.collaboration.delivery';

export function collaborationHistoryOf(
  records: readonly StoredRecord<SessionEvent>[],
): readonly CollaborationMessage[] {
  const messages = new Map<string, CollaborationMessage>();
  for (const record of records) {
    const event = record.value;
    if (event.type !== 'extension') {
      continue;
    }
    if (event.extType === COLLABORATION_MESSAGE_EVENT) {
      const message = collaborationMessageOf(event.payload);
      if (message !== undefined) {
        messages.set(message.id, message);
      }
      continue;
    }
    if (event.extType === COLLABORATION_DELIVERY_EVENT) {
      const id = stringOf(event.payload.messageId);
      const status = deliveryStatusOf(event.payload.status);
      const message = id === undefined ? undefined : messages.get(id);
      if (id !== undefined && message !== undefined && status !== undefined) {
        messages.set(id, { ...message, status });
      }
    }
  }
  return [...messages.values()];
}

function collaborationMessageOf(
  payload: Readonly<Record<string, unknown>>,
): CollaborationMessage | undefined {
  const id = stringOf(payload.id);
  const sessionId = stringOf(payload.sessionId);
  const body = stringOf(payload.body);
  const createdAt = typeof payload.createdAt === 'number' ? payload.createdAt : undefined;
  if (
    id === undefined ||
    sessionId === undefined ||
    body === undefined ||
    createdAt === undefined ||
    typeof payload.from !== 'object' ||
    payload.from === null ||
    !Array.isArray(payload.to)
  ) {
    return undefined;
  }
  const runId = stringOf(payload.runId);
  const intent = intentOf(payload.intent);
  return {
    id,
    sessionId,
    ...(runId === undefined ? {} : { runId }),
    from: payload.from as CollaborationParticipant,
    to: payload.to as CollaborationMessage['to'],
    body,
    ...(intent === undefined ? {} : { intent }),
    createdAt,
    status: deliveryStatusOf(payload.status) ?? 'queued',
  };
}

function intentOf(value: unknown): CollaborationIntent | undefined {
  return typeof value === 'string' && COLLABORATION_INTENTS.includes(value as CollaborationIntent)
    ? (value as CollaborationIntent)
    : undefined;
}

function deliveryStatusOf(value: unknown): CollaborationMessage['status'] | undefined {
  return value === 'queued' ||
    value === 'delivered' ||
    value === 'consumed' ||
    value === 'replied' ||
    value === 'completed-without-reply' ||
    value === 'failed'
    ? value
    : undefined;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function receivedIndexOf(
  outgoing: CollaborationMessage,
  records: readonly StoredRecord<SessionEvent>[],
): number {
  return records.findIndex((record) => {
    const event = record.value;
    if (event.type !== 'user.message') {
      return false;
    }
    if (event.collaborationMessageId !== undefined) {
      return event.collaborationMessageId === outgoing.id;
    }
    // 旧会话没有关联 id，仅在回放旧记录时保留兼容判定。
    return event.text === outgoing.body && event.at === outgoing.createdAt;
  });
}

export function collaborationRepliesOf(
  outgoing: CollaborationMessage,
  records: readonly StoredRecord<SessionEvent>[],
): readonly CollaborationMessage[] {
  if (outgoing.from.kind !== 'user') {
    return [];
  }
  const target = outgoing.to[0];
  if (target === undefined) {
    return [];
  }
  const receivedAt = receivedIndexOf(outgoing, records);
  if (receivedAt < 0) {
    return [];
  }
  const reply = records
    .slice(receivedAt + 1)
    .find(
      (record) =>
        record.value.type === 'assistant.message' &&
        typeof record.value.text === 'string' &&
        record.value.text.trim() !== '',
    );
  if (
    reply === undefined ||
    reply.value.type !== 'assistant.message' ||
    reply.value.text === undefined
  ) {
    return [];
  }
  return [
    {
      id: `reply:${outgoing.id}:${String(reply.seq)}`,
      sessionId: outgoing.sessionId,
      from: target,
      to: [{ kind: 'root', id: 'root', sessionId: outgoing.sessionId }],
      body: reply.value.text,
      createdAt: reply.value.at ?? outgoing.createdAt,
      status: 'delivered',
    },
  ];
}

export function collaborationMessageStatusOf(
  outgoing: CollaborationMessage,
  records: readonly StoredRecord<SessionEvent>[],
): CollaborationMessage['status'] {
  if (outgoing.status === 'failed') {
    return 'failed';
  }
  const receivedAt = receivedIndexOf(outgoing, records);
  if (receivedAt < 0) {
    return 'queued';
  }
  const after = records.slice(receivedAt + 1);
  if (
    outgoing.from.kind === 'user' &&
    after.some(
      (record) =>
        record.value.type === 'assistant.message' &&
        typeof record.value.text === 'string' &&
        record.value.text.trim() !== '',
    )
  ) {
    return 'replied';
  }
  return after.some((record) => record.value.type === 'run.settled')
    ? 'completed-without-reply'
    : 'consumed';
}
