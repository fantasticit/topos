import { openSessionLog } from '@topos/core';
import type { ToposHost } from './host.js';
import { isSessionArchived } from './archived-sessions.js';

/** 复用前读取日志事实；无法确认会话身份或读取失败时，不视为空会话。 */
export async function sessionIsEmpty(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<{ empty: boolean }> {
  try {
    const workspace = await host.workspaceOf(workspaceId);
    if (await isSessionArchived(workspace, sessionId)) {
      return { empty: false };
    }
    // 新建会话尚未发送时可能只有内存记录，还没有日志文件。
    let started = host.sessions.get(sessionId)?.workspaceId === workspaceId;
    for await (const record of openSessionLog({ store: workspace.events, sessionId }).read()) {
      if (record.value.type === 'user.message') {
        return { empty: false };
      }
      if (record.value.type === 'session.started' && record.value.sessionId === sessionId) {
        started = true;
      }
    }
    const live = host.sessions.get(sessionId);
    const idle =
      live === undefined ||
      (live.workspaceId === workspaceId &&
        live.phase === 'idle' &&
        live.lastSeq === 0 &&
        live.inputQueue.length === 0 &&
        live.dispatchingId === undefined);
    return { empty: started && idle && host.requests.list(sessionId).length === 0 };
  } catch {
    return { empty: false };
  }
}
