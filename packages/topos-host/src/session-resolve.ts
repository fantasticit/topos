import { ControlError } from '@topos/core/plugin-control';
import { createPluginSessionAccess } from './plugin-session-access.js';
import { withPluginSessionPresentation } from './plugin-session-presentation.js';
import type { ToposHost } from './host.js';

/** 直接打开与任务列表可见性无关；存在性仍由宿主权威校验。 */
export async function resolveSession(host: ToposHost, workspaceId: string, sessionId: string) {
  if (!(await createPluginSessionAccess(host).exists!(workspaceId, sessionId))) {
    throw new ControlError('NOT_FOUND', '目标会话不可用，请刷新列表后重试。');
  }
  return withPluginSessionPresentation(
    host,
    host.sessions.get(sessionId) ?? { workspaceId, sessionId, phase: 'idle' },
  );
}
