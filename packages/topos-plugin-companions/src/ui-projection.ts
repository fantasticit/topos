import type { CompanionContext } from './types.js';
import { roster } from './roster.js';
import { checkContext } from './validation.js';

export async function sidebar(env: CompanionContext) {
  const rows = await roster(env);
  const state = await env.store.read();
  return {
    items: rows.slice(0, 100).map((one) => {
      const conversation = state.conversations.find((item) => item.id === one.conversationId);
      const initials =
        conversation?.participantIds
          .map((id) => state.companions.find((item) => item.id === id)?.name.slice(0, 1) ?? '')
          .filter(Boolean) ?? [];
      return {
        key: one.id,
        title: one.name.slice(0, 160),
        summary: (one.summary ?? '').slice(0, 300),
        unread: one.unread,
        initials,
        input: { view: 'conversation', conversationId: one.conversationId },
      };
    }),
    actions: [
      { key: 'create', title: '新建伙伴', input: { view: 'create' } },
      { key: 'group', title: '新建群聊', input: { view: 'group' } },
      { key: 'direct', title: '伙伴间私聊', input: { view: 'direct' } },
      { key: 'import', title: '从本机导入', input: { view: 'import' } },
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
