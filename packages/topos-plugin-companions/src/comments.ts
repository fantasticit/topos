import { randomUUID } from 'node:crypto';
import type { CompanionContext, Conversation } from './types.js';
import { active, companionOf, fail, text } from './validation.js';
import { ensureSession, bindInstanceMemory } from './execution-access.js';
import { identityOf } from './session-identity.js';

/** 主对话评论拥有稳定平台会话；重复打开复用同一主题，不进入普通任务列表。 */
export async function openComment(env: CompanionContext, params: Record<string, unknown>) {
  const one = companionOf(await env.store.read(), text(params, 'companionId'));
  active(one);
  const messageId = text(params, 'messageId', 512);
  const excerpt = text(params, 'text', 16384);
  const agent = env.context.agent;
  if (!agent?.initializeSession) {
    fail('CAPABILITY_UNAVAILABLE', '当前宿主不支持评论，请更新后重试。');
  }
  const sessionId = await env.store.update((state) => {
    let conversation = state.conversations.find(
      (item) =>
        item.parentConversationId === one.conversationId && item.rootMessageId === messageId,
    );
    if (!conversation) {
      conversation = {
        id: randomUUID(),
        kind: 'thread',
        name: '评论',
        participantIds: [one.id],
        rootMessageId: messageId,
        parentConversationId: one.conversationId,
        revision: 1,
        status: 'active',
        sequence: 0,
        readSequence: 0,
        activity: ++state.activitySequence,
      } satisfies Conversation;
      state.conversations.push(conversation);
      state.links.push({
        conversationId: conversation.id,
        companionId: one.id,
        sessionId: randomUUID(),
      });
    }
    return state.links.find((item) => item.conversationId === conversation.id)!.sessionId;
  });
  await ensureSession(env.context, env.workspaceId, sessionId);
  await bindInstanceMemory(env.context, { id: one.id, workspaceId: env.workspaceId, sessionId });
  await agent.selectSummon(env.workspaceId, sessionId, {
    provider: '@topos/plugin-companions',
    id: one.id,
  });
  await agent.initializeSession!(sessionId, env.workspaceId, {
    presentation: { identity: identityOf(one), hidden: true, reusable: false },
    greeting: `引用原消息：\n\n${excerpt}`,
  });
  return { sessionId, workspaceId: env.workspaceId };
}
