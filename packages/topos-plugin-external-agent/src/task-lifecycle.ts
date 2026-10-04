import type { ExternalManagerOptions, ExternalTask, TaskInstruction } from './task-types.js';
import type { TaskRepository } from './task-repository.js';
import type { WorkStore } from '@topos/plugin-work';
import { settleInstruction, settleContainer, EXTERNAL_CONTAINER_ID } from './task-work.js';

/** 执行层之外的存储异常同样必须结算当前项与撤销的队列。 */
export async function failInstruction(
  repository: TaskRepository,
  options: ExternalManagerOptions,
  id: string,
  error: unknown,
): Promise<void> {
  const task = await repository.mutate(id, async (latest) => {
    const rest = { ...latest };
    delete rest.current;
    return repository.save(
      {
        ...rest,
        status: 'failed',
        error: String(error),
        queue: [],
        settlements: [
          ...(latest.settlements ?? []),
          ...latest.queue.map((instruction) => ({ instruction, status: 'cancelled' as const })),
          ...(latest.current === undefined
            ? []
            : [{ instruction: latest.current, status: 'failed' as const }]),
        ],
        turns:
          latest.turns?.map((turn) =>
            turn.status === 'running'
              ? { ...turn, status: 'failed', finishedAt: Date.now() }
              : turn,
          ) ?? [],
        cancellationVersion: (latest.cancellationVersion ?? 0) + 1,
        revision: latest.revision + 1,
        updatedAt: Date.now(),
      },
      { kind: 'state', at: Date.now() },
    );
  });
  let work;
  try {
    work = await options.work(task);
  } catch (failure) {
    if (options.repairWork === undefined) {
      throw failure;
    }
    work = await options.repairWork(task);
  }
  await settlePending(repository, task, work);
  options.notify(task, { kind: 'terminal', status: 'failed' });
}

export async function settlePending(
  repository: TaskRepository,
  task: ExternalTask,
  work: WorkStore,
): Promise<void> {
  const pending = task.settlements ?? [];
  if (pending.length === 0) {
    return;
  }
  for (const entry of pending) {
    await settleInstruction(work, entry.instruction, entry.status);
  }
  const ids = new Set(pending.map((entry) => entry.instruction.id));
  await repository.mutate(task.id, (latest) =>
    repository.save(
      {
        ...latest,
        settlements: (latest.settlements ?? []).filter((entry) => !ids.has(entry.instruction.id)),
        revision: latest.revision + 1,
        updatedAt: Date.now(),
      },
      { kind: 'state', at: Date.now() },
    ),
  );
}

/** 启动前取消按最新队列原子撤销，保留待结算身份以便故障恢复。 */
export async function cancelBeforeStart(
  repository: TaskRepository,
  task: ExternalTask,
  instruction: TaskInstruction,
  work: WorkStore,
  continueQueue = false,
): Promise<void> {
  const cancelled = await repository.mutate(task.id, (latest) => {
    if (!latest.queue.some((item) => item.id === instruction.id)) {
      return Promise.resolve(latest);
    }
    const removed = continueQueue
      ? latest.queue.filter((item) => item.id === instruction.id)
      : latest.queue;
    const status = latest.status === 'cancelled' ? 'cancelled' : 'interrupted';
    return repository.save(
      {
        ...latest,
        status: continueQueue ? 'queued' : status,
        queue: continueQueue ? latest.queue.filter((item) => item.id !== instruction.id) : [],
        settlements: [
          ...(latest.settlements ?? []),
          ...removed.map((item) => ({ instruction: item, status: 'cancelled' as const })),
        ],
        cancellationVersion: (latest.cancellationVersion ?? 0) + 1,
        revision: latest.revision + 1,
        updatedAt: Date.now(),
      },
      { kind: 'state', at: Date.now() },
    );
  });
  await settlePending(repository, cancelled, work);
  await settleInstruction(work, instruction, 'cancelled');
}

/** 修复旧版本已结束任务留下的待办父项；只结算账本，不重新执行任何指令。 */
export async function reconcileTerminalWork(
  repository: TaskRepository,
  options: ExternalManagerOptions,
): Promise<void> {
  for (const task of await repository.list()) {
    if (
      task.queue.length > 0 ||
      !['completed', 'failed', 'cancelled', 'interrupted'].includes(task.status)
    ) {
      continue;
    }
    const work = await (options.repairWork ?? options.work)(task);
    await settlePending(repository, task, work);
    const status =
      task.status === 'completed' || task.status === 'failed' ? task.status : 'cancelled';
    await settleContainer(work, `${EXTERNAL_CONTAINER_ID}-${task.id}`, status);
  }
}

/** 先原子撤销待执行指令，再结算工作项；旧执行者的回调不能取消后来恢复的轮次。 */
export async function interruptOwnedTasks(
  repository: TaskRepository,
  options: ExternalManagerOptions,
  eligible: (task: ExternalTask) => boolean,
  reason: string,
): Promise<void> {
  const failures: unknown[] = [];
  for (const entry of await repository.list()) {
    try {
      await interruptOwnedTask(repository, options, eligible, reason, entry.id);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, '外部任务批量中断未全部完成。');
  }
}

async function interruptOwnedTask(
  repository: TaskRepository,
  options: ExternalManagerOptions,
  eligible: (task: ExternalTask) => boolean,
  reason: string,
  id: string,
): Promise<void> {
  let removed: readonly TaskInstruction[] = [];
  const task = await repository.mutate(id, async (latest) => {
    if (
      !eligible(latest) ||
      latest.deliveryBlocked ||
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
        settlements: [
          ...(latest.settlements ?? []),
          ...removed.map((instruction) => ({ instruction, status: 'cancelled' as const })),
        ],
        error: reason,
        cancellationVersion: (latest.cancellationVersion ?? 0) + 1,
        revision: latest.revision + 1,
        updatedAt: Date.now(),
      },
      { kind: 'state', at: Date.now(), data: { status: 'interrupted', reason } },
    );
  });
  if (removed.length === 0) {
    return;
  }
  const work = await (options.repairWork ?? options.work)(task);
  await settlePending(repository, task, work);
  await options.audit(task, 'external-agent.interrupted', 'failed');
}
