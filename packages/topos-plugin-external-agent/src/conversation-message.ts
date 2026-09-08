import { unknownAgentEvent } from '@topos/core/protocol';
export const EXTERNAL_MESSAGE_EVENT = 'topos.external-agent.message';

export function externalMessageEvent(
  messageId: string,
  agent: string,
  text: string,
  done: boolean,
  replace = false,
  status?: string,
) {
  return unknownAgentEvent(EXTERNAL_MESSAGE_EVENT, {
    type: EXTERNAL_MESSAGE_EVENT,
    messageId,
    agent,
    text,
    done,
    replace,
    ...(status === undefined ? {} : { status }),
  });
}
