import type { PluginSessionAccess } from '@topos/plugin-node-api';
import type { AutomationRunRecord } from '../types.js';
import { automationSessionIdOfRun } from './dispatch.js';

/** 只为当前用户仍可访问的真实会话提供跳转，不把计划记录当成已创建会话。 */
export async function automationRunTarget(
  sessions: PluginSessionAccess | undefined,
  run: AutomationRunRecord,
): Promise<{ workspaceId: string; sessionId: string } | undefined> {
  const workspaceId = run.task.workspaceId;
  const sessionId =
    run.task.binding?.sessionId ?? automationSessionIdOfRun(run.taskId, run.windowKey);
  if (!workspaceId || !sessionId || run.status === 'skipped' || sessions?.exists === undefined) {
    return undefined;
  }
  return (await sessions.exists(workspaceId, sessionId)) ? { workspaceId, sessionId } : undefined;
}
