import type { SessionEvent } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { EXTERNAL_RESULT_EVENT } from './delivery.js';
import { externalMessageEvent } from './conversation-message.js';

/** 文本终端直接读取已落盘的展示正文；不依赖桌面端的具名消息事件。 */
export function projectConversationTextReplay(
  event: Extract<SessionEvent, { type: 'extension' }>,
  messageId: string,
): AgentEvent[] | undefined {
  if (
    event.extType !== EXTERNAL_RESULT_EVENT ||
    event.payload.delivery !== 'conversation' ||
    typeof event.payload.displayText !== 'string'
  ) {
    return undefined;
  }
  return [
    { type: 'message.delta', messageId, channel: 'answer', text: event.payload.displayText },
    { type: 'message.end', messageId, channel: 'answer' },
  ];
}

export function projectConversationReplay(
  event: Extract<SessionEvent, { type: 'extension' }>,
  messageId: string,
) {
  if (event.extType !== EXTERNAL_RESULT_EVENT || event.payload.delivery !== 'conversation') {
    return undefined;
  }
  const text =
    typeof event.payload.bodyText === 'string' ? event.payload.bodyText : event.payload.displayText;
  if (typeof text !== 'string') {
    return undefined;
  }
  const agent =
    typeof event.payload.agentName === 'string' ? event.payload.agentName : '外部 Agent';
  return [
    externalMessageEvent(
      messageId,
      agent,
      text,
      true,
      true,
      typeof event.payload.status === 'string' ? event.payload.status : undefined,
    ),
  ];
}
