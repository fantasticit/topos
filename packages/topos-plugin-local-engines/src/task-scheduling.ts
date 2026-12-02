import type { ExternalManagerOptions, ExternalTask, TaskInstruction } from './task-types.js';
import type { TaskRepository } from './task-repository.js';
import {
  ExternalWorkExecutionMap,
  externalWorkExecution,
  type ActiveExternalExecution,
} from './work-execution.js';
import { persistStartedInstruction, startInstructionWork } from './task-work.js';

interface SchedulingContext {
  readonly repository: TaskRepository;
  readonly options: ExternalManagerOptions;
  readonly active: ExternalWorkExecutionMap<ActiveExternalExecution>;
  readonly starting: ExternalWorkExecutionMap<Promise<void>>;
  readonly scheduled: ExternalWorkExecutionMap<Promise<void>>;
  next(task: ExternalTask): Promise<void>;
}

export async function scheduleInstruction(
  context: SchedulingContext,
  task: ExternalTask,
  instruction: TaskInstruction,
): Promise<void> {
  const active = context.active.get(task.id);
  if (active !== undefined) {
    await scheduleAfterActive(context, task, instruction, active);
    return;
  }
  const pending = context.starting.get(task.id);
  if (pending !== undefined) {
    return pending;
  }
  const work = await context.options.work(task);
  const item =
    instruction.workItem ??
    (await work.load()).find((candidate) => candidate.id === instruction.workId);
  if (item === undefined) {
    return;
  }
  const promise = startInstructionWork(
    work,
    task,
    instruction,
    context.options.lifecycleId,
    item,
  ).then(async (started) => {
    if (started !== undefined) {
      await persistStartedInstruction(context.repository, task.id, instruction, started);
    }
  });
  context.starting.set(task.id, externalWorkExecution(item), promise);
  try {
    await promise;
  } finally {
    if (context.starting.get(task.id) === promise) {
      context.starting.delete(task.id);
    }
  }
}

async function scheduleAfterActive(
  context: SchedulingContext,
  task: ExternalTask,
  instruction: TaskInstruction,
  active: ActiveExternalExecution,
): Promise<void> {
  if (context.scheduled.has(task.id)) {
    return;
  }
  const promise = active.done.then(async () => {
    const latest = await context.repository.get(task.id);
    if (context.scheduled.get(task.id) === promise) {
      context.scheduled.delete(task.id);
    }
    await context.next(latest);
  });
  await recordScheduled(context, task, instruction, promise);
}

async function recordScheduled(
  context: SchedulingContext,
  task: ExternalTask,
  instruction: TaskInstruction,
  promise: Promise<void>,
): Promise<void> {
  const work = await context.options.work(task);
  const item =
    instruction.workItem ??
    (await work.load()).find((candidate) => candidate.id === instruction.workId);
  if (item === undefined) {
    return;
  }
  context.scheduled.set(task.id, externalWorkExecution(item), promise);
  void promise
    .finally(() => {
      if (context.scheduled.get(task.id) === promise) {
        context.scheduled.delete(task.id);
      }
    })
    .catch(() => undefined);
}
