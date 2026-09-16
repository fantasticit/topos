import type { SessionEvent } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { EXTERNAL_RESULT_EVENT } from './delivery.js';
import { externalMessageEvent } from './conversation-message.js';
import { externalFileMessage } from './file-message.js';
import { externalReplayFrame, presentationRunId } from './presentation-frame.js';

/** 文本终端直接读取已落盘的展示正文；不依赖桌面端的具名消息事件。 */
export function projectConversationTextReplay(
  event: Extract<SessionEvent, { type: 'extension' }>,
  messageId: string,
): AgentEvent[] | undefined {
  if (event.extType === 'topos.external-agent.message' && typeof event.payload.text === 'string') {
    return [
      { type: 'message.delta', messageId, channel: 'answer', text: event.payload.text },
      { type: 'message.end', messageId, channel: 'answer' },
    ];
  }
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
  if (event.extType === 'topos.external-agent.message' && typeof event.payload.text === 'string') {
    return [
      externalReplayFrame(
        externalMessageEvent(
          typeof event.payload.key === 'string' ? event.payload.key : messageId,
          typeof event.payload.author === 'string' ? event.payload.author : '外部 Agent',
          event.payload.text,
          true,
          true,
        ),
        typeof event.payload.instructionId === 'string' ? event.payload.instructionId : undefined,
      ),
    ];
  }
  if (
    event.extType === 'topos.external-agent.frame' &&
    typeof event.payload.event === 'object' &&
    event.payload.event !== null
  ) {
    const frame = event.payload.event as AgentEvent;
    return [
      externalReplayFrame(
        frame,
        typeof event.payload.instructionId === 'string'
          ? event.payload.instructionId
          : presentationRunId(frame),
      ),
    ];
  }
  if (event.extType !== EXTERNAL_RESULT_EVENT || event.payload.delivery !== 'conversation') {
    return undefined;
  }
  if (event.payload.presentationRecorded === true) {
    return [];
  }
  const text =
    typeof event.payload.bodyText === 'string' ? event.payload.bodyText : event.payload.displayText;
  if (typeof text !== 'string') {
    return undefined;
  }
  const agent =
    typeof event.payload.agentName === 'string' ? event.payload.agentName : '外部 Agent';
  return [
    externalReplayFrame(
      externalMessageEvent(
        messageId,
        agent,
        externalFileMessage(text),
        true,
        true,
        typeof event.payload.status === 'string' ? event.payload.status : undefined,
      ),
      typeof event.payload.instructionId === 'string' ? event.payload.instructionId : undefined,
    ),
  ];
}
