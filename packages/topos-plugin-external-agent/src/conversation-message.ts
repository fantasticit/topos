import { unknownAgentEvent, type AgentEvent } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import type { ExternalTask } from './task-types.js';

/**
 * 实时帧：带署名的流式正文（core `speech` 一格，design §23.15 v2 修订·偏差 1）。平台按它用通用
 * 轮次组件画「另一位发言者」的回复；类型落在本插件的命名空间里，平台从类型解析 owner。
 */
export const EXTERNAL_SPEECH_FRAME = pluginEventType('@topos/plugin-external-agent', 'speech');

/** 发言者：名字原样显示，产品种子取品牌图标，挂名与目录可缺。 */
export interface ExternalSpeaker {
  readonly name: string;
  readonly product?: string | undefined;
  readonly label?: string | undefined;
  readonly where?: string | undefined;
}

/**
 * 这一轮的发言者：跑在谁身上（档案名 + 产品）、挂在谁名下（成员任务才有）、在哪个目录里做的
 * （这一轮的目录，退到上一轮、再退到任务目录）。
 */
export function speakerOfTask(task: ExternalTask, instructionId?: string): ExternalSpeaker {
  const turn = task.turns?.find((one) => one.id === instructionId);
  // 恢复路径上的任务记录可能缺目录（旧记录、只记了身份的轮次）：拿不到就不摆，不编一个。
  const directory = (turn?.directory ?? task.previousDirectory ?? task.directory) as
    { readonly cwd?: string } | undefined;
  const where = directory?.cwd;
  return {
    name: task.profile.name,
    ...(task.profile.provider === undefined ? {} : { product: task.profile.provider }),
    ...(task.member === undefined ? {} : { label: task.member }),
    ...(where === undefined || where === '' ? {} : { where }),
  };
}

export function externalMessageEvent(
  messageId: string,
  speaker: string | ExternalSpeaker,
  text: string,
  done: boolean,
  replace = false,
  status?: string,
  channel?: 'thinking',
) {
  return unknownAgentEvent(EXTERNAL_SPEECH_FRAME, {
    type: EXTERNAL_SPEECH_FRAME,
    speech: {
      messageId,
      text,
      done,
      replace,
      speaker: typeof speaker === 'string' ? { name: speaker } : speaker,
      ...(channel === undefined ? {} : { channel }),
      ...(status === undefined ? {} : { status }),
    },
  });
}

/** 本插件自己发过的那一帧正文的三格（读日志里封存的帧补收场时用）；不是这种帧即缺席。 */
export function speechFieldsOf(
  frame: AgentEvent,
): { readonly messageId: string; readonly done: boolean; readonly thinking: boolean } | undefined {
  if (frame.type !== '$unknown' || typeof frame.payload !== 'object' || frame.payload === null) {
    return undefined;
  }
  const speech = (frame.payload as Record<string, unknown>).speech;
  if (typeof speech !== 'object' || speech === null) {
    return undefined;
  }
  const row = speech as Record<string, unknown>;
  return typeof row.messageId === 'string'
    ? { messageId: row.messageId, done: row.done === true, thinking: row.channel === 'thinking' }
    : undefined;
}
