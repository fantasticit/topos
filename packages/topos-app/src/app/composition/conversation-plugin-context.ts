import type { SummonPort } from '@/features/launchpad/application/index.js';

/** 会话内插件界面要的那几样当前会话事实（结构类型，避免与 `ConversationWorkspace` 成环）。 */
interface ConversationFacts {
  readonly sessionId?: string | null | undefined;
  readonly current?: { readonly preview?: string | undefined } | undefined;
  readonly transcript: { readonly lastSeq: number };
  readonly summon?: SummonPort | undefined;
}

/** 召唤目录（会话内插件界面经 `catalog.read` 的 `summons` 读这一份）。 */
export function summonCardsOf(summon: SummonPort | undefined): readonly unknown[] {
  return summon === undefined ? [] : [...summon.experts, ...summon.groups];
}

/** 会话内插件界面看到的当前会话：标识、标题、脉冲与这段对话带着谁。 */
export function conversationOfProps(props: ConversationFacts) {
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
