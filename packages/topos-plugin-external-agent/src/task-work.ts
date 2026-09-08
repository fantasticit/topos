import { TERMINAL_WORK_STATUSES, type WorkOperation, type WorkStore } from '@topos/plugin-work';
import type { ExternalTask, TaskInstruction } from './task-types.js';
import { EXTERNAL_AGENT_NAMESPACE } from './config.js';
import { withWorkLock } from './task-work-lock.js';

export const EXTERNAL_CONTAINER_ID = 'external-agents';
export async function applyWork(
  work: WorkStore,
  operations: readonly WorkOperation[],
): Promise<void> {
  const result = await work.apply(operations);
  if (!result.ok) {
    throw new Error(result.message);
  }
}

export async function createInstructionWork(
  work: WorkStore,
  task: ExternalTask,
  instruction: TaskInstruction,
): Promise<void> {
  return withWorkLock(`parent:${EXTERNAL_CONTAINER_ID}-${task.id}`, () =>
    createInstruction(work, task, instruction),
  );
}

async function createInstruction(
  work: WorkStore,
  task: ExternalTask,
  instruction: TaskInstruction,
): Promise<void> {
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
  await applyWork(work, [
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
        assignee: {
          kind: 'extension',
          extKind: EXTERNAL_AGENT_NAMESPACE,
          params: { taskId: task.id, instructionId: instruction.id },
        },
      },
    },
  ]);
}

export async function settleInstruction(
  work: WorkStore,
  instruction: TaskInstruction,
  status: 'completed' | 'failed' | 'cancelled',
  resultLocator?: string,
): Promise<void> {
  return withWorkLock(`child:${instruction.workId}`, () =>
    settleWorkInstruction(work, instruction, status, resultLocator),
  );
}

async function settleWorkInstruction(
  work: WorkStore,
  instruction: TaskInstruction,
  status: 'completed' | 'failed' | 'cancelled',
  resultLocator?: string,
): Promise<void> {
  const current = (await work.load()).find((item) => item.id === instruction.workId);
  if (current === undefined) {
    return;
  }
  if (!TERMINAL_WORK_STATUSES.includes(current.status)) {
    await applyWork(work, [
      {
        kind: 'update',
        id: instruction.workId,
        status: status === 'completed' ? 'done' : status,
        ...(resultLocator === undefined ? {} : { outputLocator: resultLocator }),
        ...(status === 'completed' ? {} : { terminalReason: '外部任务已停止或执行失败。' }),
      },
    ]);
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
  await applyWork(work, [{ kind: 'update', id, status: status === 'completed' ? 'done' : status }]);
}
