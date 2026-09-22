import type { ExternalManager } from './task-manager.js';

/** 等待同一对话动态增长的交接链；不把“不确定待确认”当成仍在运行。 */
export async function waitExternalConversation(
  manager: ExternalManager,
  owner: string,
  workspaceId: string,
  signal?: AbortSignal,
) {
  while (!signal?.aborted) {
    const tasks = await manager.repository.list(owner, workspaceId);
    const active = tasks.filter((task) => !task.deliveryBlocked && manager.isExecuting(task.id));
    if (!active.length) {
      return tasks;
    }
    await Promise.all(active.map((task) => manager.wait(task.id, owner, signal, workspaceId)));
  }
  return manager.repository.list(owner, workspaceId);
}
