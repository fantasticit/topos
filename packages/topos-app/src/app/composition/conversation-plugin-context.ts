import type { SummonPort } from '@/features/launchpad/application/index.js';
import type { ConversationWorkspaceProps } from './ConversationWorkspace.js';

/** 召唤目录（会话内插件界面经 `catalog.read` 的 `summons` 读这一份）。 */
export function summonCardsOf(summon: SummonPort | undefined): readonly unknown[] {
  return summon === undefined ? [] : [...summon.experts, ...summon.groups];
}

/** 会话内插件界面看到的当前会话：标识、标题、脉冲与这段对话带着谁。 */
export function conversationOfProps(
  props: Pick<ConversationWorkspaceProps, 'sessionId' | 'current' | 'transcript' | 'summon'>,
) {
  const summoned = props.summon?.summoned;
  return {
    sessionId: props.sessionId ?? '',
    title: props.current?.preview ?? '',
    pulse: props.transcript.lastSeq,
    ...(summoned === null || summoned === undefined
      ? {}
      : { summon: { provider: summoned.provider, id: summoned.id } }),
  };
}
