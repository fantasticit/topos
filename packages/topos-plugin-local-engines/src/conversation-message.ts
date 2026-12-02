import { unknownAgentEvent } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import { EXTERNAL_AGENT_PLUGIN_ID } from './session-events.js';
import type { ExternalTask } from './task-types.js';

/** 实时帧：引擎轮次的脚注卡（键控、实时卡实例，交给本插件的 `turn-footer` 界面画）。 */
export const EXTERNAL_TURN_FRAME = pluginEventType(EXTERNAL_AGENT_PLUGIN_ID, 'turn');

/**
 * 这一轮的脚注卡：键 = 本轮指令，实例载荷只带「哪条会话的哪个任务、哪一轮」，界面自己去读用量。
 * 界面画不出来（插件停用、打不开）时平台照描述符画一张只有标题的通用卡。
 */
export function externalTurnFooterEvent(
  task: Pick<ExternalTask, 'id' | 'ownerSessionId' | 'workspaceId'>,
  instructionId: string,
) {
  return unknownAgentEvent(EXTERNAL_TURN_FRAME, {
    type: EXTERNAL_TURN_FRAME,
    display: {
      title: '本轮执行信息',
      placement: 'footer',
      key: `turn:${instructionId}`,
      instance: {
        surface: 'turn-footer',
        payload: {
          sessionId: task.ownerSessionId,
          workspaceId: task.workspaceId,
          taskId: task.id,
          instructionId,
        },
      },
    },
  });
}
