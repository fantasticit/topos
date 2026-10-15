import type { AgentEvent } from '@topos/core/protocol';

import { speechFieldsOf } from './conversation-message.js';

/** 标识由本插件以 instructionId:localId 构造，不解析 Provider 的自由文本。 */
export function presentationRunId(event: AgentEvent): string | undefined {
  if ('callId' in event && typeof event.callId === 'string') {
    return event.callId.split(':')[0];
  }
  return speechFieldsOf(event)?.messageId.split(':')[0];
}
