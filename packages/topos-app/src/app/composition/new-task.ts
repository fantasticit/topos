import { createLiveSession } from '@/app/composition/app-flows.js';
import type { UiSession } from '@/features/conversation/model/session.js';

type CreateArgs = Parameters<typeof createLiveSession>;
const pending = new WeakMap<CreateArgs[4], Map<string, Promise<string | null>>>();

/** 普通新建入口复用空会话；召唤、预填等专用入口仍明确创建。 */
export async function openNewTask(
  sessions: readonly UiSession[],
  ...args: CreateArgs
): Promise<string | null> {
  const [, workspaceId, workspaces, dispatch] = args;
  const target = workspaces.find((item) => item.id === workspaceId)?.id ?? workspaces[0]?.id;
  const empty = sessions
    .filter((session) => session.workspaceId === target && isUnused(session))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
  if (empty !== undefined) {
    dispatch({ type: 'begin', sessionId: empty.sessionId, workspaceId: empty.workspaceId });
    return empty.sessionId;
  }
  return createOnce(target ?? '', args);
}

function createOnce(workspaceId: string, args: CreateArgs): Promise<string | null> {
  const dispatchLive = args[4];
  let byWorkspace = pending.get(dispatchLive);
  if (byWorkspace === undefined) {
    byWorkspace = new Map();
    pending.set(dispatchLive, byWorkspace);
  }
  const existing = byWorkspace.get(workspaceId);
  if (existing !== undefined) {
    return existing;
  }
  const entries = byWorkspace;
  const operation = createLiveSession(...args).finally(() => entries.delete(workspaceId));
  entries.set(workspaceId, operation);
  return operation;
}

function isUnused(session: UiSession): boolean {
  return (
    session.phase === 'idle' &&
    session.title === undefined &&
    session.preview === undefined &&
    session.pendingRequests.length === 0 &&
    session.engine === undefined &&
    session.summon === undefined &&
    session.assistantName === undefined &&
    session.hasExternalTasks !== true
  );
}
