import { createLiveSession } from '@/app/composition/app-flows.js';
import type { UiSession } from '@/features/conversation/model/index.js';

type CreateArgs = Parameters<typeof createLiveSession>;
const pending = new WeakMap<CreateArgs[4], Map<string, Promise<string | null>>>();

/** 普通新建入口复用空会话；召唤、预填等专用入口仍明确创建。 */
export function openNewTask(
  sessions: readonly UiSession[],
  ...args: CreateArgs
): Promise<string | null> {
  const [, workspaceId, workspaces] = args;
  const target = workspaces.find((item) => item.id === workspaceId)?.id ?? workspaces[0]?.id;
  return openOnce(target ?? '', sessions, args);
}

function openOnce(
  workspaceId: string,
  sessions: readonly UiSession[],
  args: CreateArgs,
): Promise<string | null> {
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
  const operation = reuseOrCreate(workspaceId, sessions, args).finally(() =>
    entries.delete(workspaceId),
  );
  entries.set(workspaceId, operation);
  return operation;
}

async function reuseOrCreate(
  workspaceId: string,
  sessions: readonly UiSession[],
  args: CreateArgs,
): Promise<string | null> {
  const [bridge, , , dispatch] = args;
  const candidates = sessions
    .filter((session) => session.workspaceId === workspaceId && isUnused(session))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  if (bridge !== undefined) {
    for (const session of candidates) {
      try {
        const result = await bridge.call('session.is-empty', {
          workspaceId,
          sessionId: session.sessionId,
        });
        if (
          typeof result !== 'object' ||
          result === null ||
          !('empty' in result) ||
          result.empty !== true
        ) {
          continue;
        }
        await bridge.call('workspace.select', { workspaceId });
        dispatch({ type: 'begin', sessionId: session.sessionId, workspaceId });
        return session.sessionId;
      } catch {
        // 旧后台、断连或日志无法读取时，不以未知状态复用旧会话。
        break;
      }
    }
  }
  return createLiveSession(...args);
}

function isUnused(session: UiSession): boolean {
  return (
    session.phase === 'idle' &&
    session.title === undefined &&
    session.preview === undefined &&
    session.pendingRequests.length === 0 &&
    session.engine === undefined &&
    session.summon === undefined &&
    // 插件说这条会话不能当空白会话复用（U20）；带着其它展示字段的会话同样不复用。
    session.presentation?.reusable !== false &&
    session.presentation === undefined &&
    session.hasExternalTasks !== true
  );
}
