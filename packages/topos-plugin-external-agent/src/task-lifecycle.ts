import type { ExternalManagerOptions, ExternalTask, TaskInstruction } from './task-types.js';
import type { TaskRepository } from './task-repository.js';
import { settleInstruction } from './task-work.js';

/** 先原子撤销待执行指令，再结算工作项；旧执行者的回调不能取消后来恢复的轮次。 */
export async function interruptOwnedTasks(
  repository: TaskRepository,
  options: ExternalManagerOptions,
  eligible: (task: ExternalTask) => boolean,
  reason: string,
): Promise<void> {
  for (const entry of await repository.list()) {
    let removed: readonly TaskInstruction[] = [];
    const task = await repository.mutate(entry.id, async (latest) => {
      if (
        !eligible(latest) ||
        (!['running', 'queued', 'awaiting-authorization'].includes(latest.status) &&
          latest.queue.length === 0)
      ) {
        return latest;
      }
      removed = [...latest.queue, ...(latest.current === undefined ? [] : [latest.current])];
      const rest = { ...latest };
      delete rest.current;
      return repository.save(
        {
          ...rest,
          status: 'interrupted',
          queue: [],
          error: reason,
          cancellationVersion: (latest.cancellationVersion ?? 0) + 1,
          revision: latest.revision + 1,
          updatedAt: Date.now(),
        },
        { kind: 'state', at: Date.now(), data: { status: 'interrupted', reason } },
      );
    });
    if (removed.length === 0) {
      continue;
    }
    const work = await options.work(task);
    for (const instruction of removed) {
      await settleInstruction(work, instruction, 'cancelled');
    }
    await options.audit(task, 'external-agent.interrupted', 'failed');
  }
}
