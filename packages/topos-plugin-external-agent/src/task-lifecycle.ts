import type { ExternalManagerOptions, ExternalTask, TaskInstruction } from './task-types.js';
import type { TaskRepository } from './task-repository.js';
import type { WorkItem, WorkStore } from '@topos/plugin-work';
import { settleInstruction, settleContainer, EXTERNAL_CONTAINER_ID } from './task-work.js';

export function instructionAttempt(
  instruction: TaskInstruction,
  preferred?: WorkItem,
): WorkItem | undefined {
  if (preferred?.id === instruction.workId) {
    return preferred;
  }
  return instruction.workItem;
}

export function pendingSettlement(
  instruction: TaskInstruction,
  status: 'failed' | 'cancelled',
  preferred?: WorkItem,
) {
  const attempt = instructionAttempt(instruction, preferred);
  return {
    instruction,
    status,
    ...(attempt === undefined ? {} : { attempt }),
  };
}

export function taskInstructionAttempt(
  task: ExternalTask,
  instruction: TaskInstruction,
): WorkItem | undefined {
  return instructionAttempt(
    instruction,
    task.current?.id === instruction.id ? task.workAttempt : undefined,
  );
}

/** 执行层之外的存储异常同样必须结算当前项与撤销的队列。 */
export async function failInstruction(
  repository: TaskRepository,
  options: ExternalManagerOptions,
  id: string,
  error: unknown,
  attempt?: WorkItem,
): Promise<void> {
  const task = await repository.mutate(id, async (latest) => {
    const settlementAttempt = attempt ?? latest.workAttempt ?? latest.current?.workItem;
    const rest = { ...latest };
    delete rest.current;
    delete rest.workAttempt;
    return repository.save(
      {
        ...rest,
        status: 'failed',
        error: String(error),
        queue: [],
        settlements: [
          ...(latest.settlements ?? []),
          ...latest.queue.map((instruction) => ({
            instruction,
            status: 'cancelled' as const,
            ...(instruction.workItem === undefined ? {} : { attempt: instruction.workItem }),
          })),
          ...(latest.current === undefined
            ? []
            : [
                {
                  instruction: latest.current,
                  status: 'failed' as const,
                  ...(settlementAttempt === undefined ? {} : { attempt: settlementAttempt }),
                },
              ]),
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
  await settlePending(repository, task, work, attempt);
  options.notify(task, { kind: 'terminal', status: 'failed' });
}

export async function settlePending(
  repository: TaskRepository,
  task: ExternalTask,
  work: WorkStore,
  attempt?: WorkItem,
): Promise<void> {
  const pending = task.settlements ?? [];
  if (pending.length === 0) {
    return;
  }
  const settled = new Set<string>();
  for (const entry of pending) {
    const expected =
      entry.attempt ?? (attempt?.id === entry.instruction.workId ? attempt : undefined);
    // 旧格式没有保存原执行身份时保守留待人工恢复；绝不从当前世代反推旧前态。
    if (expected === undefined) {
      continue;
    }
    await settleInstruction(work, task, entry.instruction, entry.status, undefined, expected);
    settled.add(entry.instruction.id);
  }
  if (settled.size === 0) {
    return;
  }
  await repository.mutate(task.id, (latest) =>
    repository.save(
      {
        ...latest,
        settlements: (latest.settlements ?? []).filter(
          (entry) => !settled.has(entry.instruction.id),
        ),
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
  attempt?: WorkItem,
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
          ...removed.map((item) => pendingSettlement(item, 'cancelled', attempt)),
        ],
        cancellationVersion: (latest.cancellationVersion ?? 0) + 1,
        revision: latest.revision + 1,
        updatedAt: Date.now(),
      },
      { kind: 'state', at: Date.now() },
    );
  });
  await settlePending(repository, cancelled, work);
  await settleInstruction(work, task, instruction, 'cancelled', undefined, attempt);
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
    delete rest.workAttempt;
    return repository.save(
      {
        ...rest,
        status: 'interrupted',
        queue: [],
        settlements: [
          ...(latest.settlements ?? []),
          ...removed.map((instruction) =>
            pendingSettlement(
              instruction,
              'cancelled',
              taskInstructionAttempt(latest, instruction),
            ),
          ),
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
