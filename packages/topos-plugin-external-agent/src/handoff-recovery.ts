import type { TaskRepository } from './task-repository.js';

/** 接管前暂停自动投递；已越过派发边界的请求不猜测是否执行，更不自动重放。 */
export async function recoverHandoffs(
  repository: TaskRepository,
  lifecycleId: string,
  ownerAlive: (pid: number) => boolean,
) {
  for (const task of await repository.list()) {
    if (
      task.lifecycleId === lifecycleId ||
      (task.ownerPid !== undefined && ownerAlive(task.ownerPid)) ||
      !task.handoffs?.some((entry) => entry.status === 'pending' || entry.status === 'dispatching')
    ) {
      continue;
    }
    await repository.mutate(task.id, async (latest) =>
      repository.save(
        {
          ...latest,
          handoffsPaused: true,
          handoffs: (latest.handoffs ?? []).map((entry) =>
            entry.status === 'dispatching'
              ? {
                  ...entry,
                  status: 'uncertain' as const,
                  error: '宿主在派发过程中退出，请核对目标任务，未自动重放。',
                }
              : entry,
          ),
          revision: latest.revision + 1,
          updatedAt: Date.now(),
        },
        { kind: 'state', at: Date.now() },
      ),
    );
  }
}
