import type { CompanionContext, Conversation, State } from './types.js';
import { companionOf, fail, request, revision, text } from './validation.js';

function summary(state: State, conversation: Conversation, userId: string) {
  const messages = state.messages.filter((one) => one.conversationId === conversation.id);
  const last = messages.at(-1);
  const turns = state.turns.filter((one) => one.conversationId === conversation.id);
  return {
    conversationId: conversation.id,
    lastActivity: conversation.activity,
    summary: last?.text ?? null,
    updatedAt: last?.createdAt ?? null,
    unread: messages.filter(
      (one) => one.senderId !== userId && one.sequence > conversation.readSequence,
    ).length,
    phase: turns.at(-1)?.status ?? 'idle',
  };
}
export async function roster(env: CompanionContext) {
  const state = await env.store.read();
  const companions = state.companions
    .filter(
      (one) =>
        one.status !== 'deleted' && one.status !== 'archived' && one.status !== 'provisioning',
    )
    .map((one) => ({
      kind: 'companion' as const,
      id: one.id,
      name: one.name,
      followed: one.followed,
      status: one.status,
      ...summary(
        state,
        state.conversations.find((c) => c.id === one.conversationId)!,
        env.userId,
      ),
    }));
  const groups = state.conversations
    .filter((one) => one.kind === 'group' && one.status === 'active')
    .map((one) => ({
      kind: 'group' as const,
      id: one.id,
      name: one.name,
      followed: false,
      status: one.status,
      ...summary(state, one, env.userId),
    }));
  return [...companions, ...groups].sort(
    (a, b) => Number(b.followed) - Number(a.followed) || b.lastActivity - a.lastActivity,
  );
}
export async function follow(env: CompanionContext, params: Record<string, unknown>) {
  if (typeof params.followed !== 'boolean') {
    fail('INVALID_PARAMS', '关注状态无效。');
  }
  return env.store.update((state) =>
    request(state, `follow:${text(params, 'requestId')}`, params, () => {
      const one = companionOf(state, text(params, 'id'));
      revision(one.revision, params.expectedRevision);
      one.followed = params.followed as boolean;
      one.revision += 1;
      return one;
    }),
  );
}
