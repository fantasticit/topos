import { avatarOf } from './session-identity.js';
import type { CompanionContext } from './types.js';
import { roster } from './roster.js';
import { checkContext } from './validation.js';

export async function sidebar(env: CompanionContext) {
  const rows = await roster(env);
  const state = await env.store.read();
  return {
    items: await Promise.all(
      rows.slice(0, 100).map(async (one) => {
        const conversation = state.conversations.find((item) => item.id === one.conversationId);
        const initials =
          conversation?.participantIds
            .map((id) => state.companions.find((item) => item.id === id)?.name.slice(0, 1) ?? '')
            .filter(Boolean) ?? [];
        const companion = state.companions.find((item) => item.id === one.id)!;
        // 摘要读取失败不能替代持久名册；打开时仍由所有者准备主会话。
        const latest = await env.context.agent
          ?.sessionSummary?.(env.workspaceId, companion.canonicalSessionId)
          .catch(() => undefined);
        return {
          key: one.id,
          sessionId: companion.canonicalSessionId,
          openSession: { method: 'companions.ensure-main', input: { id: one.id } },
          title: one.name.slice(0, 160),
          summary: (latest?.text ?? one.summary ?? '尚无消息').slice(0, 300),
          unread: one.unread,
          initials,
          updatedAt: latest?.at ?? one.updatedAt ?? undefined,
          avatar: avatarOf(state.companions.find((item) => item.id === one.id)!),
          actions: [
            {
              key: 'profile',
              presentation: 'drawer',
              title: '伙伴设置',
              input: { view: 'profile', companionId: one.id },
            },
            {
              key: 'pin',
              title: one.followed ? '取消置顶' : '置顶',
              input: { view: 'action', action: 'pin', companionId: one.id },
            },
            {
              key: 'delete',
              title: state.companions.find((item) => item.id === one.id)?.builtin
                ? '重置资料'
                : '删除伙伴',
              input: { view: 'action', action: 'delete', companionId: one.id },
            },
          ],
          input: { view: 'conversation', conversationId: one.conversationId },
        };
      }),
    ),
    actions: [
      { key: 'create', title: '新建伙伴', input: { view: 'create' } },
      { key: 'manage', title: '管理伙伴', input: { view: 'list' } },
    ],
  };
}
export async function definitions(env: CompanionContext) {
  if (env.context.peers === undefined) {
    return { available: false, items: [] };
  }
  const result = (await env.context.peers.call(
    '@topos/plugin-team',
    'team.agents.list',
    { workspaceId: env.workspaceId },
    { signal: env.context.signal },
  )) as { profiles?: { id: string; displayName: string; runtime?: { kind: string } }[] };
  checkContext(env.context);
  return {
    available: true,
    items: (result.profiles ?? [])
      .filter((one) => one.runtime?.kind === 'topos')
      .map((one) => ({ id: one.id, name: one.displayName })),
  };
}
