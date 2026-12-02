import type { State } from './types.js';
import { fail } from './validation.js';

const whole = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const named = (value: unknown) => typeof value === 'string' && value.length > 0;
function unique(values: readonly { id: string }[]): boolean {
  return (
    values.every((one) => named(one?.id)) &&
    new Set(values.map((one) => one.id)).size === values.length
  );
}
export function validateState(state: State, workspaceId: string): void {
  const basic =
    whole(state.activitySequence) && unique(state.companions) && unique(state.conversations);
  if (!basic || !unique(state.messages) || !unique(state.turns)) {
    corrupt();
  }
  const ids = new Set(state.companions.map((one) => one.id));
  if (state.primaryCompanionId !== undefined && !ids.has(state.primaryCompanionId)) {
    corrupt();
  }
  const conversations = new Map(state.conversations.map((one) => [one.id, one]));
  const validCompanions = state.companions.every(
    (one) =>
      one.workspaceId === workspaceId &&
      named(one.name) &&
      (one.toolNames === undefined ||
        (Array.isArray(one.toolNames) && one.toolNames.every(named))) &&
      whole(one.revision) &&
      named(one.canonicalSessionId) &&
      conversations.has(one.conversationId) &&
      typeof one.followed === 'boolean' &&
      [
        'provisioning',
        'needs-attention',
        'active',
        'pausing',
        'paused',
        'archived',
        'deleted',
      ].includes(one.status),
  );
  const validConversations = state.conversations.every(
    (one) =>
      ['main', 'group', 'direct', 'thread'].includes(one.kind) &&
      ['active', 'archived'].includes(one.status) &&
      Array.isArray(one.participantIds) &&
      one.participantIds.every((id) => ids.has(id)) &&
      whole(one.sequence) &&
      whole(one.readSequence) &&
      one.readSequence <= one.sequence &&
      whole(one.activity),
  );
  if (!validCompanions || !validConversations) {
    corrupt();
  }
  const messages = state.messages.every(
    (one) =>
      conversations.has(one.conversationId) &&
      typeof one.text === 'string' &&
      whole(one.sequence) &&
      one.sequence > 0,
  );
  const links = state.links.every(
    (one) =>
      conversations.has(one.conversationId) && ids.has(one.companionId) && named(one.sessionId),
  );
  const turns = state.turns.every(
    (one) =>
      conversations.has(one.conversationId) &&
      [
        'queued',
        'running',
        'needs-input',
        'needs-attention',
        'stopping',
        'completed',
        'no-output',
        'failed',
        'cancelled',
      ].includes(one.status) &&
      Array.isArray(one.steps) &&
      one.steps.length <= 6 &&
      whole(one.next) &&
      one.next <= one.steps.length,
  );
  if (!messages || !links || !turns) {
    corrupt();
  }
}
function corrupt(): never {
  return fail('STATE_CORRUPT', '本地记录结构不完整，请保留原数据并检查诊断。');
}
