import { EXTERNAL_LANGUAGE_DIRECTIVE } from './conversation-context.js';
import { workspacePrefix, scopeKey } from './scope.js';
import { deliversToOwnerInbox } from './delivery.js';
import type { ProviderEvent, ProviderResult } from './ports.js';
import type { ExternalManagerOptions, ExternalTask, TaskInstruction } from './task-types.js';
import type { TaskRepository } from './task-repository.js';
import { settleInstruction } from './task-work.js';
import { errorText } from './providers/shared.js';
import { cancelBeforeStart, settlePending } from './task-lifecycle.js';
import { EXTERNAL_QUEUE_PROMOTION } from './task-types.js';
import { createTaskObservation } from './task-observation.js';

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
): Promise<void> {
  const { options, repository } = context;
  const task = await repository.get(taskId);
  const instruction = task.queue.find((entry) => entry.id === instructionId);
  if (instruction === undefined) {
    return;
  }
  const work = await options.work(task);
  const promotion = () => signal.reason === EXTERNAL_QUEUE_PROMOTION;
  if (!context.authorized(task) || signal.aborted) {
    await cancelBeforeStart(repository, task, instruction, work, promotion());
    return;
  }
  const claimed = await claimInstruction(context, task, instruction, signal);
  if (claimed === undefined) {
    await cancelBeforeStart(repository, task, instruction, work, promotion());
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
    current = await observe(current, event);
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
      /*
       * **语言规矩加在这一格，两条投递分支共用一处。**
       *
       * 加在 `conversationPrompt` 里盖不住另一条分支（没有对话历史时它原样交出
       * `instruction.text`），而这条规矩与有没有历史无关。加在三家 provider 的参数里
       * 会变成三份——`claude` 有 `--append-system-prompt`，Codex 走 `thread/start`
       * 这条 RPC、Gemini 的参数表里也没有对应项，而本仓对 Codex 的参数只有二手证据。
       * 轮次文本是三家都一定收得到的那一格。
       */
      const body =
        current.delivery === 'conversation' && options.conversationPrompt !== undefined
          ? await options.conversationPrompt(current, instruction.text)
          : instruction.text;
      const prompt = `${body}\n\n${EXTERNAL_LANGUAGE_DIRECTIVE}`;
      current = await recordInput(context, current, instruction, prompt);
      await options.audit(current, 'external-agent.start', 'succeeded');
      return options.adapters[current.profile.provider].run({
        profile: current.profile,
        cwd: current.directory.cwd,
        prompt,
        ...(current.providerSessionId === undefined
          ? {}
          : { sessionId: current.providerSessionId }),
        /*
         * **档位取任务上的那一份**（`ExternalTask.access`），不是每条指令各带一份：
         * 它是这次任务的边界，追加的那一句用的是同一档。不给时 provider 走它自己的
         * 缺省（最宽），那是 `@` 出来的外部 Agent 那条路的既有行为。
         */
        ...(current.access === undefined ? {} : { access: current.access }),
        signal,
        emit,
      });
    });
  } catch (error) {
    result = { status: signal.aborted ? 'cancelled' : 'failed', error: errorText(error) };
  } finally {
    await observe.dispose();
  }
  if (signal.aborted) {
    result = { ...result, status: 'cancelled' };
  }
  result = withFailureReason(result, reportedError);
  // 执行器统一收束：启动/目录异常和取消竞态也必须结束实时消息。
  if (result.error !== undefined && result.error !== reportedError) {
    await emit({ kind: 'error', message: result.error });
  }
  const terminal: ProviderEvent = { kind: 'terminal', status: result.status };
  if (!terminalRecorded) {
    await emit(terminal);
  }
  const text =
    output.join('') + (outputLength >= 1024 * 1024 ? '\n输出过长，完整内容见任务日志。' : '');
  await finishWithNotification(context, current, instruction, result, text, promotion());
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

async function finish(
  context: TaskExecutionContext,
  task: ExternalTask,
  instruction: TaskInstruction,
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
  const inbox = {
    ...(task.delivery === 'conversation'
      ? {
          delivery: task.delivery,
          ...(options.presentationRecorded ? { presentationRecorded: true } : {}),
          inputText: instruction.text,
          agentName: task.profile.name,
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
  await settleInstruction(await options.work(task), instruction, result.status, blob.locator);
  const current = await repository.mutate(task.id, async (latest) => {
    const rest = { ...latest };
    delete rest.current;
    delete rest.error;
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
                })),
              ],
            }
          : {}),
        result: blob,
        turns: (latest.turns ?? []).map((turn) =>
          turn.id === instruction.id
            ? {
                ...turn,
                status: result.status,
                finishedAt: Date.now(),
                ...(result.usage ? { usage: result.usage } : {}),
                ...(latest.observation ? { observation: latest.observation } : {}),
              }
            : turn,
        ),
        status: settledTaskStatus(latest, result, continueQueue),
        ...(result.error === undefined ? {} : { error: result.error }),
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
}

function settledTaskStatus(
  task: ExternalTask,
  result: ProviderResult,
  continueQueue: boolean,
): ExternalTask['status'] {
  if (task.status === 'interrupted') {
    return 'interrupted';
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

async function recordInput(
  context: TaskExecutionContext,
  task: ExternalTask,
  instruction: TaskInstruction,
  prompt: string,
): Promise<ExternalTask> {
  const { options, repository } = context;
  // 在任何 CLI 输入写入之前记下完整文本。
  await options.journal.append(task, {
    kind: 'input',
    at: Date.now(),
    instructionId: instruction.id,
    text: prompt,
  });
  const input = await options.journal.result(prompt);
  return repository.patch(task.id, {
    observation: {
      version: (task.observation?.version ?? 0) + 1,
      generation: 0,
      instructionId: instruction.id,
      phase: 'starting',
      health: 'unknown',
      lastActivityAt: Date.now(),
      sent: { characters: prompt.length, bytes: Buffer.byteLength(prompt, 'utf8') },
    },
    turns: [
      ...(task.turns ?? []),
      { id: instruction.id, text: instruction.text, at: Date.now(), input, status: 'running' },
    ],
  });
}
