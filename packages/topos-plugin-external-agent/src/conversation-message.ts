import { unknownAgentEvent } from '@topos/core/protocol';
/** 实时帧（agent 事件）的类型；桌面端按它画具名回复，随界面迁移（C8-6）改名。 */
export const EXTERNAL_MESSAGE_FRAME = 'topos.external-agent.message';

export function externalMessageEvent(
  messageId: string,
  agent: string,
  text: string,
  done: boolean,
  replace = false,
  status?: string,
  channel?: 'thinking',
) {
  return unknownAgentEvent(EXTERNAL_MESSAGE_FRAME, {
    type: EXTERNAL_MESSAGE_FRAME,
    messageId,
    agent,
    text,
    done,
    replace,
    ...(channel === undefined ? {} : { channel }),
    ...(status === undefined ? {} : { status }),
  });
}
