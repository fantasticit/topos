import {
  sameWorkAssignee,
  type ExtensionAssignee,
  type WorkAssignee,
  type WorkItem,
} from '@topos/plugin-work';

import { EXTERNAL_AGENT_NAMESPACE, requiredText } from './config.js';

export interface ExternalWorkExecution {
  readonly taskId: string;
  readonly instructionId: string;
  readonly workId: string;
  readonly assignee: WorkAssignee;
  readonly lifecycleId: string | undefined;
  readonly attempt: number | undefined;
}

export type ActiveExternalExecution = { abort: AbortController; done: Promise<void> };

export function externalWorkAssignee(taskId: string, instructionId: string): ExtensionAssignee {
  return {
    kind: 'extension',
    extKind: EXTERNAL_AGENT_NAMESPACE,
    params: { taskId, instructionId },
  };
}

export function externalWorkExecution(item: WorkItem): ExternalWorkExecution;
export function externalWorkExecution(
  item: WorkItem,
  required: false,
): ExternalWorkExecution | undefined;
export function externalWorkExecution(
  item: WorkItem,
  required = true,
): ExternalWorkExecution | undefined {
  const assignee = item.assignee;
  if (assignee.kind !== 'extension' || assignee.extKind !== EXTERNAL_AGENT_NAMESPACE) {
    if (required) {
      throw new Error('外部执行者指派无效。');
    }
    return undefined;
  }
  const taskId = assignee.params.taskId;
  const instructionId = assignee.params.instructionId;
  if (
    typeof taskId !== 'string' ||
    taskId.trim() === '' ||
    typeof instructionId !== 'string' ||
    instructionId.trim() === ''
  ) {
    if (required) {
      requiredText(taskId, '外部任务标识');
      requiredText(instructionId, '外部指令标识');
    }
    return undefined;
  }
  if (!sameWorkAssignee(assignee, externalWorkAssignee(taskId, instructionId))) {
    if (required) {
      throw new Error('外部执行者指派无效。');
    }
    return undefined;
  }
  return {
    taskId,
    instructionId,
    workId: item.id,
    assignee,
    lifecycleId: item.lifecycleId,
    attempt: item.attempt,
  };
}

export function sameExternalWorkExecution(
  left: ExternalWorkExecution,
  right: ExternalWorkExecution,
): boolean {
  return (
    left.taskId === right.taskId &&
    left.instructionId === right.instructionId &&
    left.workId === right.workId &&
    left.lifecycleId === right.lifecycleId &&
    left.attempt === right.attempt &&
    sameWorkAssignee(left.assignee, right.assignee)
  );
}

export class ExternalWorkExecutionMap<T> {
  private readonly entries = new Map<
    string,
    { readonly execution: ExternalWorkExecution; readonly value: T }
  >();

  public get(taskId: string): T | undefined {
    return this.entries.get(taskId)?.value;
  }

  public set(taskId: string, execution: ExternalWorkExecution, value: T): void {
    this.entries.set(taskId, { execution, value });
  }

  public has(taskId: string): boolean {
    return this.entries.has(taskId);
  }

  public delete(taskId: string): boolean {
    return this.entries.delete(taskId);
  }

  public *values(): IterableIterator<T> {
    for (const entry of this.entries.values()) {
      yield entry.value;
    }
  }

  public match(
    item: WorkItem,
  ): { readonly execution: ExternalWorkExecution; readonly value: T } | undefined {
    const execution = externalWorkExecution(item, false);
    if (execution === undefined) {
      return undefined;
    }
    const current = this.entries.get(execution.taskId);
    return current !== undefined && sameExternalWorkExecution(current.execution, execution)
      ? current
      : undefined;
  }

  public matches(item: WorkItem): boolean {
    return this.match(item) !== undefined;
  }

  public matchesOrThrow(item: WorkItem, message: string): boolean {
    const execution = externalWorkExecution(item);
    if (!this.has(execution.taskId) || this.matches(item)) {
      return this.has(execution.taskId);
    }
    throw new Error(message);
  }
}
