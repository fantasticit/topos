import type { PluginSessionAccess } from '@topos/plugin-node-api';

import type { ToposHost } from './host.js';

/** 插件控制面只取得会话存在性与创建能力，不接触宿主队列、运行器或内部表。 */
export function createPluginSessionAccess(host: ToposHost): PluginSessionAccess {
  return Object.freeze({
    list: (workspaceId: string) => host.listSessions(workspaceId),
    async create(sessionId: string, workspaceId: string): Promise<void> {
      await host.createSession(sessionId, workspaceId);
    },
    phase: (sessionId: string) => host.sessions.get(sessionId)?.phase,
  });
}
