import type { WorkOperation, WorkStore } from '@topos/plugin-work';
import type { ExternalTask, TaskInstruction } from './task-types.js';
import { EXTERNAL_AGENT_NAMESPACE } from './config.js';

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
  const containerId = `${EXTERNAL_CONTAINER_ID}-${task.id}`;
  if (!(await work.load()).some((item) => item.id === containerId)) {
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
  const current = (await work.load()).find((item) => item.id === instruction.workId);
  if (current === undefined || ['done', 'failed', 'cancelled'].includes(current.status)) {
    return;
  }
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
