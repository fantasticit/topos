import type { PluginSessionAccess } from '@topos/plugin-node-api';
import { listSessionIds } from '@topos/core';

import { isSessionArchived } from './archived-sessions.js';
import type { ToposHost } from './host.js';

async function sessionIdentifiers(
  host: ToposHost,
  workspaceId: string,
): ReturnType<PluginSessionAccess['list']> {
  const workspace = await host.workspaceOf(workspaceId);
  const sessionIds = [...(await listSessionIds(workspace))];
  const seen = new Set(sessionIds);
  for (const session of host.sessions.list()) {
    if (session.workspaceId === workspaceId && !seen.has(session.sessionId)) {
      seen.add(session.sessionId);
      sessionIds.push(session.sessionId);
    }
  }
  return sessionIds.map((sessionId) => ({ sessionId, workspaceId }));
}

/** 插件控制面只取得会话存在性与创建能力，不接触宿主队列、运行器或内部表。 */
export function createPluginSessionAccess(host: ToposHost): PluginSessionAccess {
  return Object.freeze({
    async exists(workspaceId: string, sessionId: string): Promise<boolean> {
      const live = host.sessions.get(sessionId);
      if (live !== undefined && live.workspaceId !== workspaceId) {
        return false;
      }
      const workspace = await host.workspaceOf(workspaceId);
      const known = live !== undefined || (await listSessionIds(workspace)).includes(sessionId);
      return known && !(await isSessionArchived(workspace, sessionId));
    },
    list: (workspaceId: string) => sessionIdentifiers(host, workspaceId),
    async create(sessionId: string, workspaceId: string): Promise<void> {
      await host.createSession(sessionId, workspaceId);
    },
    phase: (sessionId: string) => host.sessions.get(sessionId)?.phase,
  });
}
