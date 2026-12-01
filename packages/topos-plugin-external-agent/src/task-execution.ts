import { acknowledgeProviderEvent, deliveryReceipt, settledTurn } from './task-input.js';
import { executeProvider } from './provider-execution.js';
import { workspacePrefix, scopeKey } from './scope.js';
import { deliversToOwnerInbox } from './delivery.js';
import type { ProviderEvent, ProviderResult } from './ports.js';
import type { ExternalManagerOptions, ExternalTask, TaskInstruction } from './task-types.js';
import type { TaskRepository } from './task-repository.js';
import { settleInstruction } from './task-work.js';
import { errorText } from './providers/shared.js';
import { denialCause, processDenialOf } from './failure-cause.js';
import { cancelBeforeStart, settlePending } from './task-lifecycle.js';
import { EXTERNAL_QUEUE_PROMOTION } from './task-types.js';
import { createTaskObservation } from './task-observation.js';
import { recordExternalSuccess } from './config.js';
import { invalidateNativeContinuity } from './native-continuity.js';
import type { WorkItem } from '@topos/plugin-work';

export interface TaskExecutionContext {
  readonly options: ExternalManagerOptions;
  readonly repository: TaskRepository;
  authorized(task: ExternalTask): boolean;
  next(task: ExternalTask): Promise<void>;
}

export async function executeInstruction(
  context: TaskExecutionContext,
  taskId: string,
  instructionId: string,
  signal: AbortSignal,
  attempt?: WorkItem,
): Promise<void> {
  const { options, repository } = context;
  const task = await repository.get(taskId);
  const instruction = task.queue.find((entry) => entry.id === instructionId);
  if (instruction === undefined) {
    return;
  }
  const work = await options.work(task);
  const executingAttempt = await executionAttempt(work, instruction, attempt);
  if (executingAttempt === undefined) {
    return;
  }
  const promotion = () => signal.reason === EXTERNAL_QUEUE_PROMOTION;
  if (!context.authorized(task) || signal.aborted) {
    await cancelBeforeStart(repository, task, instruction, work, promotion(), executingAttempt);
    return;
  }
  const claimed = await claimInstruction(context, task, instruction, executingAttempt, signal);
  if (claimed === undefined) {
    await cancelBeforeStart(repository, task, instruction, work, promotion(), executingAttempt);
    return;
  }
  let current = claimed;
  const output: string[] = [];
  let outputLength = 0;
  let reportedError: string | undefined;
  let terminalRecorded = false;
  const observe = createTaskObservation(repository, instructionId);
  const emit = async (event: ProviderEvent) => {
    await options.journal.append(current, {
      kind: 'provider',
      at: Date.now(),
      instructionId,
      data: event,
    });
    current = await invalidateNativeContinuity(repository, current, event);
    current = await observe(current, event);
    current = await acknowledgeProviderEvent(context, current, event, instructionId);
    if (event.kind === 'session') {
      current = await repository.patch(taskId, { providerSessionId: event.sessionId });
    }
    if (event.kind === 'text' && outputLength < 1024 * 1024) {
      output.push(event.text);
      outputLength += event.text.length;
    }
    if (event.kind === 'error') {
      reportedError = event.message;
    }
    if (event.kind === 'terminal') {
      terminalRecorded = true;
    } else {
      options.notify(current, event);
    }
  };
  let result: ProviderResult;
  try {
    result = await options.workspace.exclusive(current.directory, signal, async () => {
      if (signal.aborted) {
        return { status: 'cancelled' };
      }
      await options.workspace.materialize(current.directory);
      return executeProvider(
        context,
        () => current,
        (task) => {
          current = task;
        },
        instruction,
        signal,
        emit,
      );
    });
  } catch (error) {
    result = thrownResult(error, signal.aborted);
  } finally {
    await observe.dispose();
  }
  if (signal.aborted) {
    result = { ...result, status: 'cancelled' };
  }
  await completeExecution(
    context,
    current,
    instruction,
    executingAttempt,
    result,
    reportedError,
    terminalRecorded,
    emit,
    output,
    outputLength,
    promotion(),
  );
}

/** 结算前清掉上一轮的执行身份与失败事实；本轮的失败另由 {@link failureFields} 写回。 */
function withoutAttempt(task: ExternalTask): ExternalTask {
  const rest = { ...task };
  delete rest.current;
  delete rest.workAttempt;
  delete rest.error;
  delete rest.failureCause;
  return rest;
}

/** 本轮的失败原因与结构化类别；成功或取消不留类别。 */
function failureFields(result: ProviderResult): Pick<ExternalTask, 'error' | 'failureCause'> {
  return {
    ...(result.error === undefined ? {} : { error: result.error }),
    ...(result.status === 'failed' && result.cause !== undefined
      ? { failureCause: result.cause }
      : {}),
  };
}

/** 执行抛错的结果：平台拒绝启动的类别读 `error.code`，界面据此选恢复动作。 */
function thrownResult(error: unknown, aborted: boolean): ProviderResult {
  const denial = processDenialOf(error);
  return {
    status: aborted ? 'cancelled' : 'failed',
    error: errorText(error),
    ...(denial === undefined ? {} : { cause: denialCause(denial) }),
  };
}

async function executionAttempt(
  work: import('@topos/plugin-work').WorkStore,
  instruction: TaskInstruction,
  expected?: WorkItem,
): Promise<WorkItem | undefined> {
  return expected ?? (await work.load()).find((item) => item.id === instruction.workId);
}

async function completeExecution(
  context: TaskExecutionContext,
  task: ExternalTask,
  instruction: TaskInstruction,
  attempt: WorkItem,
  input: ProviderResult,
  reportedError: string | undefined,
  terminalRecorded: boolean,
  emit: (event: ProviderEvent) => Promise<void>,
  output: readonly string[],
  outputLength: number,
  continueQueue: boolean,
): Promise<void> {
  const result = withFailureReason(input, reportedError);
  // 执行器统一收束：启动/目录异常和取消竞态也必须结束实时消息。
  if (result.error !== undefined && result.error !== reportedError) {
    await emit({ kind: 'error', message: result.error });
  }
  if (!terminalRecorded) {
    await emit({ kind: 'terminal', status: result.status });
  }
  const text =
    output.join('') + (outputLength >= 1024 * 1024 ? '\n输出过长，完整内容见任务日志。' : '');
  await finishWithNotification(context, task, instruction, attempt, result, text, continueQueue);
}

function withFailureReason(
  result: ProviderResult,
  reportedError: string | undefined,
): ProviderResult {
  if (result.status !== 'failed' || result.error?.trim()) {
    return result;
  }
  return {
    ...result,
    error:
      reportedError?.trim() ||
      '外部程序执行失败，但未提供具体原因。请检查程序版本与登录状态后重试。',
  };
}

async function finishWithNotification(
  context: TaskExecutionContext,
  task: ExternalTask,
  instruction: TaskInstruction,
  attempt: WorkItem,
  result: ProviderResult,
  text: string,
  continueQueue: boolean,
): Promise<void> {
  const { options } = context;
  let delivered = false;
  try {
    await finish(
      context,
      task,
      instruction,
      attempt,
      result,
      text,
      () => {
        delivered = true;
        options.notify(task, { kind: 'terminal', status: result.status });
      },
      continueQueue,
    );
  } catch (error) {
    if (!delivered) {
      options.notify(task, { kind: 'error', message: errorText(error) });
      options.notify(task, { kind: 'terminal', status: 'failed' });
    }
    throw error;
  }
}

async function recordAvailability(
  options: ExternalManagerOptions,
  task: ExternalTask,
  result: ProviderResult,
) {
  if (result.status !== 'completed') {
    return;
  }
  await recordExternalSuccess(options.docs, task.profile, Date.now()).catch((error: unknown) =>
    options.journal.append(task, {
      kind: 'state',
      at: Date.now(),
      data: { availabilityError: errorText(error) },
    }),
  );
}

async function finish(
  context: TaskExecutionContext,
  task: ExternalTask,
  instruction: TaskInstruction,
  attempt: WorkItem,
  result: ProviderResult,
  text: string,
  delivered: () => void,
  continueQueue: boolean,
): Promise<void> {
  const { options, repository } = context;
  const blob = await options.journal.result(text);
  await options.journal.append(task, {
    kind: 'result',
    at: Date.now(),
    instructionId: instruction.id,
    data: result,
    blob,
  });
  await recordAvailability(options, task, result);
  const inbox = {
    ...(task.delivery === 'conversation'
      ? {
          delivery: task.delivery,
          ...(options.presentationRecorded ? { presentationRecorded: true } : {}),
          inputText: instruction.text,
          agentName: task.profile.name,
          // 品牌图标种子：结果重放生成的发言者据此与实时帧画同一张脸。
          agentProduct: task.profile.provider,
          bodyText: `${text}${result.error === undefined ? '' : `\n\n执行未完成：${result.error}`}`,
          displayText: `**${task.profile.name.replace(/[\\`*_[\]]/gu, '\\$&')}**\n\n${text}${result.error === undefined ? '' : `\n\n执行未完成：${result.error}`}`,
        }
      : {}),
    taskId: task.id,
    userId: task.userId,
    workspaceId: task.workspaceId,
    instructionId: instruction.id,
    sessionId: task.sessionId,
    status: result.status,
    result: blob,
    text: `外部任务 ${task.profile.name}（${task.id}）执行结果：\n状态：${result.status}\n${result.error === undefined ? '' : `错误：${result.error}\n`}${text}`,
  };
  if (deliversToOwnerInbox(task)) {
    await options.docs.write(
      `${workspacePrefix(task)}/inbox/${scopeKey(task.ownerSessionId)}/${instruction.id}.json`,
      JSON.stringify(inbox),
    );
  }
  await options.resultReady?.(task);
  // 完成可见之前，其他执行者必须已经能读到这一轮的持久结果。
  delivered();
  await settleExecutedWork(options, task, instruction, attempt, result, blob.locator);
  const current = await repository.mutate(task.id, async (latest) => {
    const rest = withoutAttempt(latest);
    return repository.save(
      {
        ...rest,
        ...(result.status === 'cancelled' && !continueQueue
          ? {
              queue: [],
              cancellationVersion: (latest.cancellationVersion ?? 0) + 1,
              settlements: [
                ...(latest.settlements ?? []),
                ...latest.queue.map((item) => ({
                  instruction: item,
                  status: 'cancelled' as const,
                  ...(item.workItem === undefined ? {} : { attempt: item.workItem }),
                })),
              ],
            }
          : {}),
        result: blob,
        turns: (latest.turns ?? []).map((turn) =>
          turn.id === instruction.id ? settledTurn(turn, result, latest) : turn,
        ),
        status: settledTaskStatus(latest, result, continueQueue),
        deliveryBlocked:
          (result.status === 'failed' &&
            latest.turns?.some(
              (turn) =>
                turn.id === instruction.id && deliveryReceipt(turn, result).status === 'uncertain',
            )) ??
          false,
        ...failureFields(result),
        ...(result.sessionId === undefined ? {} : { providerSessionId: result.sessionId }),
        updatedAt: Date.now(),
        revision: latest.revision + 1,
      },
      { kind: 'state', at: Date.now(), data: { status: result.status } },
    );
  });
  await settlePending(repository, current, await options.work(current));
  await options.audit(
    current,
    'external-agent.settle',
    result.status === 'completed' ? 'succeeded' : 'failed',
  );
  await context.next(current);
  await options.afterInstruction?.(current, instruction);
}

async function settleExecutedWork(
  options: ExternalManagerOptions,
  task: ExternalTask,
  instruction: TaskInstruction,
  attempt: WorkItem,
  result: ProviderResult,
  locator: string,
): Promise<void> {
  await settleInstruction(
    await options.work(task),
    task,
    instruction,
    result.status,
    locator,
    attempt,
  );
}

function settledTaskStatus(
  task: ExternalTask,
  result: ProviderResult,
  continueQueue: boolean,
): ExternalTask['status'] {
  if (task.status === 'interrupted') {
    return 'interrupted';
  }
  if (
    result.status === 'failed' &&
    task.turns?.some(
      (turn) =>
        turn.id === task.current?.id && deliveryReceipt(turn, result).status === 'uncertain',
    )
  ) {
    return 'failed';
  }
  if (task.queue.length > 0 && (result.status !== 'cancelled' || continueQueue)) {
    return 'queued';
  }
  return result.status;
}

async function claimInstruction(
  context: TaskExecutionContext,
  task: ExternalTask,
  instruction: TaskInstruction,
  attempt: WorkItem,
  signal: AbortSignal,
) {
  const { options, repository } = context;
  let claimed = false;
  const current = await repository.mutate(task.id, async (latest) => {
    if (
      !context.authorized(latest) ||
      signal.aborted ||
      latest.status === 'cancelled' ||
      !latest.queue.some((item) => item.id === instruction.id)
    ) {
      return latest;
    }
    claimed = true;
    return repository.save(
      {
        ...latest,
        status: 'running',
        observation: {
          version: (latest.observation?.version ?? 0) + 1,
          instructionId: instruction.id,
          generation: latest.observation?.generation ?? 0,
          phase: 'preparing',
          health: 'unknown',
          lastActivityAt: Date.now(),
        },
        current: instruction,
        workAttempt: attempt,
        lastInstruction: {
          id: instruction.id,
          text: instruction.sourceText ?? instruction.text,
          at: instruction.at,
          ...(instruction.queueEdited !== true ? {} : { queueEdited: true }),
          ...(instruction.inputId === undefined ? {} : { inputId: instruction.inputId }),
        },
        queue: latest.queue.filter((entry) => entry.id !== instruction.id),
        ownerPid: options.pid,
        lifecycleId: options.lifecycleId,
        revision: latest.revision + 1,
        updatedAt: Date.now(),
      },
      { kind: 'state', at: Date.now(), data: { status: 'running', instructionId: instruction.id } },
    );
  });
  return claimed ? current : undefined;
}
