import type { ExternalManager } from './task-manager.js';
import type { ExternalTask } from './task-types.js';
import { TaskAdmissionDenied, type TaskAdmissionGuard } from './task-repository.js';
import { createInstructionWork } from './task-work.js';

export async function admitNewTask(
  manager: ExternalManager,
  task: ExternalTask,
  admission?: TaskAdmissionGuard,
) {
  try {
    return await manager.repository.mutate(
      task.id,
      async (latest) => {
        manager.assertOwner(latest);
        if (latest.status !== 'awaiting-authorization' || !manager.authorized(latest)) {
          throw new TaskAdmissionDenied('任务已停止或授权已失效。');
        }
        const instruction = latest.queue[0]!;
        const workItem = await createInstructionWork(
          await manager.options.work(latest),
          latest,
          instruction,
        );
        return manager.repository.save(
          {
            ...latest,
            status: 'queued',
            queue: [{ ...instruction, workItem }, ...latest.queue.slice(1)],
            revision: latest.revision + 1,
            updatedAt: Date.now(),
          },
          { kind: 'state', at: Date.now() },
        );
      },
      admission,
    );
  } catch (error) {
    if (error instanceof TaskAdmissionDenied) {
      await manager.repository.mutate(task.id, async (latest) => {
        // 只撤销本次尚未入队的创建，不覆盖并发用户操作已推进的任务。
        if (
          latest.status !== 'awaiting-authorization' ||
          latest.queue[0]?.id !== task.queue[0]?.id
        ) {
          return latest;
        }
        return manager.repository.save(
          {
            ...latest,
            status: 'cancelled',
            queue: [],
            revision: latest.revision + 1,
            updatedAt: Date.now(),
          },
          { kind: 'state', at: Date.now() },
        );
      });
    }
    throw error;
  }
}
