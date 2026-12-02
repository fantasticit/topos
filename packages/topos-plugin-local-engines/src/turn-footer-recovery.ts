import type { SessionContext } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { EXTERNAL_TURN_FRAME, externalTurnFooterEvent } from './conversation-message.js';
import { externalPresentedFrames } from './session-events.js';
import type { ExternalTask } from './task-types.js';

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 只追加本插件自己的键控语义纠正，不改旧正文、旧日志或其他任务。 */
export async function restoreExternalTurnFooters(
  task: ExternalTask,
  openSession: (workspaceId: string, sessionId: string) => Promise<SessionContext>,
  record: (
    task: ExternalTask,
    events: readonly AgentEvent[],
    instructionId?: string,
  ) => Promise<void>,
): Promise<void> {
  const session = await openSession(task.workspaceId, task.ownerSessionId);
  const latest = new Map<string, Record<string, unknown>>();
  for (const frame of externalPresentedFrames(await session.log.records())) {
    if (
      frame.taskId !== task.id ||
      frame.event.type !== '$unknown' ||
      frame.event.unknownType !== EXTERNAL_TURN_FRAME
    ) {
      continue;
    }
    const display = recordOf(recordOf(frame.event.payload).display);
    const instance = recordOf(recordOf(display.instance).payload);
    if (
      instance.taskId !== task.id ||
      instance.sessionId !== task.ownerSessionId ||
      typeof instance.instructionId !== 'string' ||
      display.key !== `turn:${instance.instructionId}`
    ) {
      continue;
    }
    latest.set(instance.instructionId, {
      placement: display.placement,
      workspaceId: instance.workspaceId,
    });
  }
  for (const [instructionId, display] of latest) {
    if (display.placement === 'footer' && display.workspaceId === task.workspaceId) {
      continue;
    }
    await record(task, [externalTurnFooterEvent(task, instructionId)], instructionId);
  }
}
