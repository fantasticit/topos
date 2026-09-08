import type { SessionEvent } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import {
  externalMessageEvent,
  providerThought,
  type ExternalTask,
  type TaskEvent,
  type ProviderEvent,
} from '@topos/plugin-external-agent';

/** 补回旧记录中已经公开的思考分片，不读取 CLI 私有上下文、不重放指令。 */
export function externalThinkingFrames(
  task: ExternalTask,
  records: readonly { event: TaskEvent }[],
  logged: readonly SessionEvent[],
): AgentEvent[] {
  const present = new Set(
    logged.flatMap((event) => {
      if (event.type !== 'extension' || event.extType !== 'topos.external-agent.frame') {
        return [];
      }
      const frame = event.payload.event as AgentEvent;
      if (frame?.type !== '$unknown' || typeof frame.payload !== 'object' || !frame.payload) {
        return [];
      }
      const payload = frame.payload as Record<string, unknown>;
      return payload.channel === 'thinking' && payload.done === true ? [payload.messageId] : [];
    }),
  );
  const thoughts = new Map<string, string[]>();
  const statuses = new Map<string, string>();
  for (const { event } of records) {
    const id = event.instructionId ?? task.id;
    if (event.kind === 'result') {
      statuses.set(id, String((event.data as { status?: string })?.status ?? task.status));
    }
    const provider = event.data as ProviderEvent | undefined;
    if (event.kind !== 'provider' || provider?.kind !== 'observation') {
      continue;
    }
    const text = providerThought(provider.data);
    if (text === undefined) {
      continue;
    }
    const chunks = thoughts.get(id) ?? [];
    chunks.push(text);
    thoughts.set(id, chunks);
  }
  return [...thoughts].flatMap(([id, chunks]) => {
    const messageId = `${id}:__topos_thinking`;
    return present.has(messageId)
      ? []
      : [
          externalMessageEvent(
            messageId,
            task.profile.name,
            chunks.join(''),
            true,
            true,
            statuses.get(id) ?? task.status,
            'thinking',
          ),
        ];
  });
}
