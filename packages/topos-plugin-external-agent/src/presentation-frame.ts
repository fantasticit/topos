import type { AgentEvent } from '@topos/core/protocol';

/** 标识由本插件以 instructionId:localId 构造，不解析 Provider 的自由文本。 */
export function presentationRunId(event: AgentEvent): string | undefined {
  if ('callId' in event && typeof event.callId === 'string') {
    return event.callId.split(':')[0];
  }
  if (event.type === '$unknown' && typeof event.payload === 'object' && event.payload !== null) {
    const messageId = (event.payload as Record<string, unknown>).messageId;
    if (typeof messageId === 'string') {
      return messageId.split(':')[0];
    }
  }
  return undefined;
}
