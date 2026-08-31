import {
  assertSafePathSegment,
  type PluginControlContext,
  type WorkspaceContext,
} from '@topos/core';
import { createWorkStore } from './store.js';
import { applyWorkOperation } from './tree.js';
import { workItemViewOf } from './publish.js';

function requiredString(params: Readonly<Record<string, unknown>>, field: string): string {
  const value = params[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} 必须是非空字符串。`);
  }
  return assertSafePathSegment(value, field);
}

/** 完整任务树快照，不按执行者分类丢弃项目。 */
export async function workTreeControl(
  context: PluginControlContext,
  params: Readonly<Record<string, unknown>>,
) {
  const facts = context.adapters.host;
  if (
    typeof facts !== 'object' ||
    facts === null ||
    !('openWorkspace' in facts) ||
    typeof facts.openWorkspace !== 'function'
  ) {
    throw new Error('当前宿主未提供工作区服务。');
  }
  const workspace = await (
    facts as { openWorkspace(id: string): Promise<WorkspaceContext> }
  ).openWorkspace(requiredString(params, 'workspaceId'));
  const sessionId = requiredString(params, 'sessionId');
  const events = workspace.process.storage.createEventStore(workspace.scope.paths.work);
  const store = createWorkStore({
    session: { sessionId, streamId: `session-${sessionId}`, store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  return (await store.load()).map(workItemViewOf);
}
