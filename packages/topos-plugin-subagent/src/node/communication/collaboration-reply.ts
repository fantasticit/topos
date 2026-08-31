import type { CollaborationMessage } from './collaboration.js';
import { AssetControlError as HostError } from '../control-facts.js';

export function assertValidCollaborationReply(
  history: readonly CollaborationMessage[],
  input: {
    readonly replyTo: string;
    readonly senderSessionId: string;
    readonly targetSessionId: string;
  },
): void {
  const original = history.find((message) => message.id === input.replyTo);
  const isExpectedReply =
    original?.from.kind === 'user' &&
    original.to.some((participant) => participant.sessionId === input.senderSessionId) &&
    input.targetSessionId === original.sessionId;
  if (!isExpectedReply) {
    throw new HostError('COLLABORATION_INVALID_REPLY', 'replyTo 未关联当前 Agent 收到的用户消息。');
  }
}
