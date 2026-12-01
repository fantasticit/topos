import {
  TERMINAL_WORK_STATUSES,
  type WorkItem,
  type WorkOperation,
  type WorkStore,
} from '@topos/plugin-work';
import type { ExternalTask, TaskInstruction } from './task-types.js';
import type { TaskRepository } from './task-repository.js';
import { withWorkLock } from './task-work-lock.js';
import { externalConditionAssignee, externalWorkAssignee } from './work-execution.js';

export const EXTERNAL_CONTAINER_ID = 'external-agents';
export async function applyWork(
  work: WorkStore,
  operations: readonly WorkOperation[],
): Promise<readonly WorkItem[]> {
  const result = await work.apply(operations);
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.items;
}

export async function createInstructionWork(
  work: WorkStore,
  task: ExternalTask,
  instruction: TaskInstruction,
): Promise<WorkItem> {
  return withWorkLock(`parent:${EXTERNAL_CONTAINER_ID}-${task.id}`, () =>
    createInstruction(work, task, instruction),
  );
}

export async function startInstructionWork(
  work: WorkStore,
  task: ExternalTask,
  instruction: TaskInstruction,
  lifecycleId: string,
  attempt: WorkItem,
): Promise<WorkItem | undefined> {
  const result = await work.apply([
    {
      kind: 'update',
      id: instruction.workId,
      status: 'in_progress',
      ifStatus: 'pending',
      ifAssignee: externalConditionAssignee(attempt, task, instruction.id),
      ifLifecycleId: attempt.lifecycleId ?? null,
      ifAttempt: attempt.attempt ?? null,
      startedAt: Date.now(),
      lifecycleId,
    },
  ]);
  if (!result.ok && result.code !== 'stale-write') {
    throw new Error(result.message);
  }
  return result.ok ? result.items.find((item) => item.id === instruction.workId) : undefined;
}

export async function persistStartedInstruction(
  repository: TaskRepository,
  taskId: string,
  instruction: TaskInstruction,
  started: WorkItem,
): Promise<void> {
  await repository.mutate(taskId, (latest) =>
    repository.save(
      {
        ...latest,
        queue: latest.queue.map((entry) =>
          entry.id === instruction.id ? { ...entry, workItem: started } : entry,
        ),
        ...(latest.current?.id === instruction.id ? { workAttempt: started } : {}),
        revision: latest.revision + 1,
        updatedAt: Date.now(),
      },
      { kind: 'state', at: Date.now() },
    ),
  );
}

async function createInstruction(
  work: WorkStore,
  task: ExternalTask,
  instruction: TaskInstruction,
): Promise<WorkItem> {
  const containerId = `${EXTERNAL_CONTAINER_ID}-${task.id}`;
  const container = (await work.load()).find((item) => item.id === containerId);
  if (container === undefined) {
    await applyWork(work, [
      {
        kind: 'create',
        item: {
          id: containerId,
          title: `外部任务 · ${task.profile.name}`,
          status: 'pending',
          scope: 'session',
          assignee: { kind: 'self' },
          origin: { kind: 'model' },
          parallelChildren: false,
        },
      },
    ]);
  } else if (TERMINAL_WORK_STATUSES.includes(container.status)) {
    await applyWork(work, [{ kind: 'reopen', id: containerId }]);
  }
  const items = await applyWork(work, [
    {
      kind: 'create',
      item: {
        id: instruction.workId,
        parentId: containerId,
        title: instruction.text.slice(0, 100),
        detail: instruction.text,
        scope: 'session',
        status: 'pending',
        origin: { kind: 'model' },
        assignee: externalWorkAssignee(task, instruction.id),
      },
    },
  ]);
  const created = items.find((item) => item.id === instruction.workId);
  if (created === undefined) {
    throw new Error('外部指令工作项创建后无法读取。');
  }
  return created;
}

export async function settleInstruction(
  work: WorkStore,
  task: ExternalTask,
  instruction: TaskInstruction,
  status: 'completed' | 'failed' | 'cancelled',
  resultLocator?: string,
  attempt?: WorkItem,
): Promise<void> {
  return withWorkLock(`child:${instruction.workId}`, () =>
    settleWorkInstruction(work, task, instruction, status, resultLocator, attempt),
  );
}

async function settleWorkInstruction(
  work: WorkStore,
  task: ExternalTask,
  instruction: TaskInstruction,
  status: 'completed' | 'failed' | 'cancelled',
  resultLocator?: string,
  expected?: WorkItem,
): Promise<void> {
  const current = expected ?? (await work.load()).find((item) => item.id === instruction.workId);
  if (current === undefined) {
    return;
  }
  if (!TERMINAL_WORK_STATUSES.includes(current.status)) {
    const result = await work.apply([
      {
        kind: 'update',
        id: instruction.workId,
        status: status === 'completed' ? 'done' : status,
        ifStatus: current.status,
        ifAssignee: externalConditionAssignee(current, task, instruction.id),
        ifLifecycleId: current.lifecycleId ?? null,
        ifAttempt: current.attempt ?? null,
        ...(resultLocator === undefined ? {} : { outputLocator: resultLocator }),
        ...(status === 'completed' ? {} : { terminalReason: '外部任务已停止或执行失败。' }),
      },
    ]);
    if (!result.ok) {
      if (result.code === 'stale-write') {
        return;
      }
      throw new Error(result.message);
    }
  }
  if (current.parentId !== undefined) {
    await settleContainer(work, current.parentId, status);
  }
}

/** 父项只在所有子项收尾后结算，避免完成后仍显示待办或占用进度。 */
export async function settleContainer(
  work: WorkStore,
  id: string,
  status: 'completed' | 'failed' | 'cancelled',
): Promise<void> {
  return withWorkLock(`parent:${id}`, () => closeContainer(work, id, status));
}

async function closeContainer(
  work: WorkStore,
  id: string,
  status: 'completed' | 'failed' | 'cancelled',
): Promise<void> {
  const items = await work.load();
  const parent = items.find((item) => item.id === id);
  if (
    parent === undefined ||
    TERMINAL_WORK_STATUSES.includes(parent.status) ||
    items.some((item) => item.parentId === id && !TERMINAL_WORK_STATUSES.includes(item.status))
  ) {
    return;
  }
  const result = await work.apply([
    {
      kind: 'update',
      id,
      status: status === 'completed' ? 'done' : status,
      ifStatus: parent.status,
      ifAssignee: parent.assignee,
      ifLifecycleId: parent.lifecycleId ?? null,
      ifAttempt: parent.attempt ?? null,
    },
  ]);
  if (!result.ok && result.code !== 'stale-write') {
    throw new Error(result.message);
  }
}
