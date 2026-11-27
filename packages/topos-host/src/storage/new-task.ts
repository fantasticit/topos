import { randomUUID } from 'node:crypto';
import type { ToposHost } from '../host.js';
import { resolveNewTaskLocation } from './directories.js';
/** 仅无显式工作区的新任务消费位置偏好，既有工作区保持原 root。 */
export async function createTaskWithStorageDefaults(
  host: ToposHost,
  sessionId?: string,
  workspaceId?: string,
) {
  if (workspaceId !== undefined) {
    return host.createSession(sessionId, workspaceId);
  }
  const id = sessionId ?? randomUUID();
  const root = await resolveNewTaskLocation(host.process, host.userId, id);
  if (!root) {
    return host.createSession(id, workspaceId);
  }
  const workspace = await host.createWorkspace(randomUUID(), '任务工作区', root);
  return host.createSession(id, workspace.id);
}
