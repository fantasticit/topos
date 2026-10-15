import type { ExtensionEvent } from '@topos/core/extension';
import type { ReplayEntryContent } from '@topos/core/observability';

/** 观察回放只搬运模型已经读取的正文；任务与展示内部字段仍留在审计日志。 */
export function externalAgentReplayEntry(event: ExtensionEvent): ReplayEntryContent | undefined {
  const text = event.payload.text;
  if (typeof text !== 'string') {
    return undefined;
  }
  return {
    kind: 'other',
    eventType: 'extension',
    extType: event.extType,
    extensionPayload: { text },
  };
}
