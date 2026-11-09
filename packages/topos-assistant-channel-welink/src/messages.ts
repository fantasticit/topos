import { randomUUID } from 'node:crypto';
import type { InboundMessage } from '@topos/plugin-assistant-channels';
import { nonEmpty, recordOf, WELINK_CONNECTION_ACCOUNT } from './auth.js';

export function inboundOf(
  frame: Record<string, unknown>,
  legacy: boolean,
): InboundMessage | undefined {
  if (frame.type === 'invoke') {
    return frame.action === 'startRequestRun' || frame.action === 'chat'
      ? invokedChatOf(frame, legacy)
      : undefined;
  }
  const text = nonEmpty(frame.text);
  const sender = nonEmpty(frame.sender) ?? (legacy ? WELINK_CONNECTION_ACCOUNT : undefined);
  const conversation = nonEmpty(frame.conversation) ?? sender;
  if (text === undefined || sender === undefined || conversation === undefined) {
    return undefined;
  }
  return {
    id: nonEmpty(frame.id) ?? randomUUID(),
    sender,
    conversation,
    text,
    group: frame.group === true,
    mentioned: frame.mentioned === true,
    context: JSON.stringify({ session: conversation }),
    receivedAt: typeof frame.receivedAt === 'number' ? frame.receivedAt : Date.now(),
  };
}

function invokedChatOf(
  frame: Record<string, unknown>,
  legacy: boolean,
): InboundMessage | undefined {
  const payload = recordOf(frame.payload);
  const sender = legacy ? WELINK_CONNECTION_ACCOUNT : nonEmpty(payload.sendUserAccount);
  const group = legacy ? undefined : nonEmpty(payload.imGroupId);
  const remoteSession = nonEmpty(frame.welinkSessionId);
  const session = nonEmpty(payload.toolSessionId) ?? remoteSession;
  // WeLink 转发发给机器人的群消息，部分消息没有 mentioned 字段。
  const mentioned =
    group !== undefined && (payload.mentioned === undefined || payload.mentioned === true);
  const rawText = nonEmpty(payload.text);
  const text = nonEmpty(legacy || mentioned ? rawText?.replace(/^@\S+\s*/u, '') : rawText);
  if (sender === undefined || session === undefined || text === undefined) {
    return undefined;
  }
  return {
    id: chatIdOf(frame, payload, sender, remoteSession ?? session),
    sender,
    conversation: legacy ? session : (group ?? remoteSession ?? session),
    text,
    group: group !== undefined,
    mentioned,
    context: JSON.stringify({ session }),
    receivedAt: Date.now(),
  };
}

function chatIdOf(
  frame: Record<string, unknown>,
  payload: Record<string, unknown>,
  sender: string,
  session: string,
): string {
  const run = nonEmpty(payload.runId);
  return (
    nonEmpty(payload.messageId) ??
    (run === undefined ? undefined : JSON.stringify([session, sender, run])) ??
    nonEmpty(frame.traceId) ??
    randomUUID()
  );
}

export function sessionFromContext(context: string): string | undefined {
  try {
    return nonEmpty(recordOf(JSON.parse(context)).session);
  } catch {
    return undefined;
  }
}
