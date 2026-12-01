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

/**
 * 指令项的执行者信封。展示身份**只取任务快照**（派发时整份克隆的档案），不读当前配置：
 * 档案此后被改名、换提供方或删除，已经派出去的那一项仍挂在当时实际执行的那一位名下。
 */
export function externalWorkAssignee(
  task: { readonly id: string; readonly profile: { readonly id: string; readonly name: string } },
  instructionId: string,
): ExtensionAssignee {
  return {
    kind: 'extension',
    extKind: EXTERNAL_AGENT_NAMESPACE,
    performer: { ref: task.profile.id, label: task.profile.name },
    params: { taskId: task.id, instructionId },
  };
}

/** 落盘信封上的展示身份：缺席合法（升级前的旧项）；在场则必须两格都是非空字符串。 */
function performerOf(
  assignee: ExtensionAssignee,
): { readonly ref: string; readonly label: string } | null | undefined {
  const performer = assignee.performer as unknown;
  if (performer === undefined) {
    return undefined;
  }
  if (typeof performer !== 'object' || performer === null) {
    return null;
  }
  const { ref, label } = performer as Record<string, unknown>;
  return typeof ref === 'string' && ref !== '' && typeof label === 'string' && label !== ''
    ? { ref, label }
    : null;
}

/**
 * 信封是否正是本插件为这条指令写下的形状。**新旧两种都认**：旧项没有展示身份，新项有。
 * 用该项自己的展示身份重建后全等比较，多出任何别的字段（例如并发键）仍判无效。
 */
function ownExternalAssignee(
  assignee: ExtensionAssignee,
  taskId: string,
  instructionId: string,
): boolean {
  const performer = performerOf(assignee);
  if (performer === null) {
    return false;
  }
  return sameWorkAssignee(assignee, {
    kind: 'extension',
    extKind: EXTERNAL_AGENT_NAMESPACE,
    ...(performer === undefined ? {} : { performer }),
    params: { taskId, instructionId },
  });
}

/**
 * 条件写要比对的信封：**以该项落盘的为准**，只要它仍是这条指令的信封。升级前落盘的旧项没有展示身份，
 * 现拼新形状去比会失配成 `stale-write` 并被静默吞掉，那一项就永远停在原状态（诊断 E3）。
 * 已改派给别的指令时退回现拼的信封，让条件写照常失配、保留新负责人。
 */
export function externalConditionAssignee(
  item: WorkItem | undefined,
  task: Parameters<typeof externalWorkAssignee>[0],
  instructionId: string,
): WorkAssignee {
  const assignee = item?.assignee;
  return assignee?.kind === 'extension' &&
    assignee.extKind === EXTERNAL_AGENT_NAMESPACE &&
    ownExternalAssignee(assignee, task.id, instructionId)
    ? assignee
    : externalWorkAssignee(task, instructionId);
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
  if (!ownExternalAssignee(assignee, taskId, instructionId)) {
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
