import type { UiSession } from '@/features/conversation/model/index.js';

export function olderStatus(incoming: number | undefined, current: number | undefined): boolean {
  return incoming !== undefined && current !== undefined && incoming < current;
}

export function keepLiveSessionDetails(
  current: readonly UiSession[],
  incoming: readonly UiSession[],
): readonly UiSession[] {
  const previous = new Map(current.map((session) => [session.sessionId, session]));
  const ids = new Set(incoming.map((session) => session.sessionId));
  // 任务列表的缺席不能撤销独立解析过的会话；显式移除仍走原移除路径。
  const retained = current.filter(
    (session) => session.presentation?.hidden && !ids.has(session.sessionId),
  );
  return [...incoming, ...retained].map((session) => {
    const prior = previous.get(session.sessionId);
    if (prior === undefined || prior.workspaceId !== session.workspaceId) {
      return session;
    }
    const preview = session.preview || prior.preview || session.preview;
    if (olderStatus(session.statusRevision, prior.statusRevision)) {
      const {
        phase,
        statusRevision,
        pendingRequests,
        runOutcome,
        failedUserFrameId,
        failedInputText,
      } = prior;
      return {
        ...withRequestOutcomesKept(prior, session),
        preview,
        phase,
        statusRevision,
        pendingRequests,
        runOutcome,
        failedUserFrameId,
        failedInputText,
      };
    }
    const runOutcome =
      session.runOutcome ?? (session.phase === prior.phase ? prior.runOutcome : undefined);
    return {
      ...withRequestOutcomesKept(prior, session),
      preview,
      runOutcome,
      failedUserFrameId: session.phase === prior.phase ? prior.failedUserFrameId : undefined,
      failedInputText: session.phase === prior.phase ? prior.failedInputText : undefined,
    };
  });
}

export function hydratedSessions(
  previous: readonly UiSession[],
  incoming: readonly UiSession[],
  workspaceId: string | undefined,
): readonly UiSession[] {
  const sessions =
    workspaceId === undefined
      ? incoming
      : [
          ...previous.filter((session) => session.workspaceId !== workspaceId),
          ...incoming.filter((session) => session.workspaceId === workspaceId),
        ];
  return keepLiveSessionDetails(previous, sessions);
}

/**
 * 作答落点只记在界面进程里，后台列回或重新解析的会话从不带它；整份替换会让答过的
 * 卡片退回无状态。合并时以新对象带来的为准，缺的从旧对象补。
 */
export function withRequestOutcomesKept(
  prior: UiSession | undefined,
  session: UiSession,
): UiSession {
  if (prior?.requestOutcomes === undefined) {
    return session;
  }
  return { ...session, requestOutcomes: { ...prior.requestOutcomes, ...session.requestOutcomes } };
}
