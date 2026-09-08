import { unknownAgentEvent, type AgentEvent } from '@topos/core/protocol';

/** 标识由本插件以 instructionId:localId 构造，不解析 Provider 的自由文本。 */
export function presentationRunId(event: AgentEvent): string | undefined {
  if (event.type === 'artifact.published') {
    return event.artifact.origin.runId;
  }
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

/** 网络去重仍用 replay 运行标识；呈现单独保留真实轮次，避免文件落到另一条回复。 */
export function externalReplayFrame(event: AgentEvent, instructionId?: string): AgentEvent {
  return instructionId === undefined
    ? event
    : unknownAgentEvent('topos.external-agent.replay-frame', {
        type: 'topos.external-agent.replay-frame',
        event,
        runId: instructionId,
      });
}
