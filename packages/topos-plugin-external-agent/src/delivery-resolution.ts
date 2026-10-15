import type { ExternalManager } from './task-manager.js';
import type { AuthorizeTask } from './task-types.js';

/** 用户核对不确定轮次后只放行尚未执行的队列，绝不重排失败的原指令。 */
export async function resumeExternalDelivery(
  manager: ExternalManager,
  taskId: string,
  owner: string,
  workspaceId: string,
  instructionId: string,
  authorize: AuthorizeTask,
) {
  const task = await manager.repository.get(taskId, owner, workspaceId);
  manager.assertOwner(task);
  if (!task.deliveryBlocked || task.turns?.at(-1)?.id !== instructionId) {
    throw new Error('该轮次已变化，请刷新执行记录后重新确认。');
  }
  if (!(await manager.authorize(task, authorize))) {
    throw new Error('继续执行未获授权。');
  }
  const resumed = await manager.repository.mutateOwned(
    task.id,
    owner,
    workspaceId,
    async (latest) => {
      manager.assertOwner(latest);
      if (latest.revision !== task.revision) {
        throw new Error('任务状态已变化，请重新确认。');
      }
      return manager.repository.save(
        {
          ...latest,
          deliveryBlocked: false,
          lifecycleId: manager.options.lifecycleId,
          ownerPid: manager.options.pid,
          revision: latest.revision + 1,
          updatedAt: Date.now(),
        },
        {
          kind: 'state',
          at: Date.now(),
          instructionId,
          data: { action: 'resume-pending-after-uncertain' },
        },
      );
    },
  );
  await manager.next(resumed);
  return resumed;
}
