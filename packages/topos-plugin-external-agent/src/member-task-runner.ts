import { randomUUID } from 'node:crypto';

import type { MemberActivityRouter, MemberActivitySink } from './member-activity.js';
import type { AgentProfile, ExternalAccess } from './ports.js';
import type { ExternalManager } from './task-manager.js';

export interface ExternalMemberTaskRequest {
  readonly profile: AgentProfile;
  readonly text: string;
  readonly project: string;
  readonly access: ExternalAccess;
  readonly delivery: 'conversation';
  readonly member: string;
  readonly signal: AbortSignal;
  readonly onProgress?: ((note: string) => void) | undefined;
  /** 见 {@link ExternalTask.correlationKey}。 */
  readonly correlationKey?: string | undefined;
  /** 这次任务的结构化过程流（执行导轨 B1），每一条带回 `correlationKey`。 */
  readonly onActivity?: MemberActivitySink | undefined;
}

export interface ExternalMemberTaskOutcome {
  readonly status: string;
  readonly text: string;
  readonly error?: string | undefined;
}

export type ExternalMemberTaskRunner = (
  request: ExternalMemberTaskRequest,
) => Promise<ExternalMemberTaskOutcome>;

type MemberTaskManager = Pick<ExternalManager, 'dispatch' | 'wait' | 'cancel' | 'options'>;

/** 将外部 Agent 的持久任务适配成成员执行通道；任务所有权与取消语义留在插件内。 */
export function createExternalMemberTaskRunner(
  manager: MemberTaskManager,
  activity?: MemberActivityRouter,
): (ownerSessionId: string, workspaceId: string) => ExternalMemberTaskRunner {
  return (ownerSessionId, workspaceId) => async (request) => {
    const sessionId = `member-${randomUUID()}`;
    // 出口在派出之前登记：第一帧到达时它已经在。只认这一次任务独有的会话标识。
    const unregister =
      activity === undefined || request.onActivity === undefined
        ? () => undefined
        : activity.register(sessionId, request.correlationKey ?? '', request.onActivity);
    try {
      return await runMemberTask(manager, ownerSessionId, workspaceId, sessionId, request);
    } finally {
      unregister();
    }
  };
}

async function runMemberTask(
  manager: MemberTaskManager,
  ownerSessionId: string,
  workspaceId: string,
  sessionId: string,
  request: ExternalMemberTaskRequest,
): Promise<ExternalMemberTaskOutcome> {
  const task = await manager.dispatch(
    {
      profile: request.profile,
      text: request.text,
      project: request.project,
      access: request.access,
      delivery: request.delivery,
      origin: 'member',
      member: request.member,
      ...(request.correlationKey === undefined ? {} : { correlationKey: request.correlationKey }),
      ownerSessionId,
      sessionId,
      workspaceId,
    },
    async () => true,
  );
  const stop = (): void => {
    void manager.cancel(task.id, ownerSessionId).catch(() => undefined);
  };
  request.signal.addEventListener('abort', stop, { once: true });
  if (request.signal.aborted) {
    stop();
  }
  let settled;
  try {
    settled = await manager.wait(task.id, ownerSessionId, request.signal);
  } finally {
    request.signal.removeEventListener('abort', stop);
  }
  return {
    status: settled.status,
    text: settled.result === undefined ? '' : await manager.options.journal.text(settled.result),
    ...(settled.error === undefined ? {} : { error: settled.error }),
  };
}
