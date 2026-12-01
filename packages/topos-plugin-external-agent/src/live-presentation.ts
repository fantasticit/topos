import type { SessionContext, SessionEvent } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { externalFileMessage, externalFilePaths } from './file-message.js';
import {
  externalMessageEvent,
  externalTurnFooterEvent,
  speakerOfTask,
} from './conversation-message.js';
import { createProviderPresentation, providerEventThought } from './presentation.js';
import { restorePresentationFiles } from './presentation-restore.js';
import { isEngineProfile } from './engine/engines.js';
import type { ProviderEvent, ProviderResult } from './ports.js';
import type { ExternalTask, TaskEvent } from './task-types.js';

/**
 * 哪些任务的执行过程逐帧进处理记录、产出文件进资料库：对话投递任务（交接、团队成员），以及
 * 模型优先绑定的引擎会话（按推荐补充裁决）。两者走同一台状态机，差别只在正文由谁承载——
 * 对话任务的回复是本插件的具名发言帧；引擎会话整条归本插件，回复已是会话自己的
 * `assistant.message`，这里只收正文里的文件、不再发发言帧，避免同一句出现两次。
 */
export function turnPresentationOf(task: ExternalTask): 'speech' | 'process' | undefined {
  if (task.delivery === 'conversation') {
    return 'speech';
  }
  return isEngineProfile(task.profile) ? 'process' : undefined;
}

interface TurnView {
  readonly instruction: string;
  /** `speech`：正文画成具名发言帧；`process`：只呈现过程与文件。 */
  readonly mode: 'speech' | 'process';
  readonly tools: ReturnType<typeof createProviderPresentation>;
  readonly messages: Map<string, string>;
  readonly thoughts: Set<string>;
  status: 'completed' | 'failed' | 'cancelled';
  startedAt?: number;
  finishedAt?: number;
  result?: ProviderResult;
}

export interface ExternalPresentationOptions {
  readonly openSession: (workspaceId: string, sessionId: string) => Promise<SessionContext>;
  readonly record: (task: ExternalTask, events: readonly AgentEvent[]) => Promise<void>;
  readonly files: (
    task: ExternalTask,
    instruction: string,
    paths: readonly string[],
    provenance?: 'write' | 'mention',
  ) => Promise<boolean>;
  readonly emit: (task: ExternalTask, event: AgentEvent) => void;
  readonly forgetFiles?: (instruction: string) => void;
}

/** Provider TaskEvent 到会话事实的所有者状态机；端口只承接宿主 I/O。 */
export function createExternalPresentation(options: ExternalPresentationOptions) {
  const turns = new Map<string, TurnView>();
  const viewOf = (
    task: ExternalTask,
    mode: TurnView['mode'],
    instruction = task.current?.id ?? task.id,
  ) => {
    let view = turns.get(instruction);
    if (view === undefined) {
      view = {
        instruction,
        mode,
        tools: createProviderPresentation(task.profile.provider, instruction),
        messages: new Map(),
        thoughts: new Set(),
        status: 'completed',
      };
      turns.set(instruction, view);
    }
    return view;
  };
  return {
    async observe(task: ExternalTask, event: TaskEvent) {
      const mode = turnPresentationOf(task);
      if (mode === undefined || !isPresentationEvent(event)) {
        return;
      }
      const view = viewOf(task, mode, event.instructionId);
      if (event.kind === 'input') {
        view.startedAt = event.at;
        await recordText(options, task, view, {
          kind: 'text',
          text: '',
          messageId: '__topos_state',
        });
        await options.record(task, [externalTurnFooterEvent(task, view.instruction)]);
        return;
      }
      if (event.kind === 'result') {
        settleView(view, event);
        return;
      }
      await observeProvider(options, task, view, event.data as ProviderEvent);
    },
    async complete(task: ExternalTask) {
      const mode = turnPresentationOf(task);
      if (mode === undefined) {
        return;
      }
      const view = viewOf(task, mode);
      await options.record(task, await settledFrames(options, task, view));
      // 用量账本只随对话任务记：引擎会话的用量入账不在这次裁决范围内（见 slices/p1-h.md）。
      if (view.mode === 'speech') {
        await recordAccountingSafely(options, task, view);
      }
      options.forgetFiles?.(view.instruction);
      turns.delete(view.instruction);
    },
    failed: (task: ExternalTask, event: ProviderEvent) =>
      emitFailedPresentation(options, turns.get(task.current?.id ?? task.id), task, event),
    restoreFiles: (task: ExternalTask, records: readonly { event: TaskEvent }[]) =>
      restorePresentationFiles(task, records, options),
  };
}

function isPresentationEvent(
  event: TaskEvent,
): event is TaskEvent & { kind: 'input' | 'provider' | 'result'; instructionId: string } {
  return (
    (event.kind === 'provider' || event.kind === 'result' || event.kind === 'input') &&
    event.instructionId !== undefined
  );
}

function settleView(view: TurnView, event: TaskEvent): void {
  const result = event.data as ProviderResult;
  view.status = result.status ?? 'failed';
  view.result = result;
  view.finishedAt = event.at;
}

async function observeProvider(
  options: ExternalPresentationOptions,
  task: ExternalTask,
  view: TurnView,
  provider: ProviderEvent,
): Promise<void> {
  if (provider.kind === 'text') {
    await recordText(options, task, view, provider);
    return;
  }
  if (provider.kind === 'observation' || provider.kind === 'tool' || provider.kind === 'thinking') {
    await observeProviderData(options, task, view, provider);
    return;
  }
  if (provider.kind === 'error') {
    await recordText(options, task, view, {
      kind: 'text',
      messageId: 'error',
      text: `\n执行未完成：${provider.message}`,
    });
  }
}

async function observeProviderData(
  options: ExternalPresentationOptions,
  task: ExternalTask,
  view: TurnView,
  provider: ProviderEvent,
): Promise<void> {
  const thought = providerEventThought(provider);
  if (thought !== undefined) {
    await recordText(
      options,
      task,
      view,
      { kind: 'text', text: thought, messageId: '__topos_thinking' },
      'thinking',
    );
  }
  const projected = view.tools.project(provider);
  if (projected.events.length > 0 && view.messages.size === 0) {
    await recordText(options, task, view, { kind: 'text', text: '' });
  }
  await options.record(task, projected.events);
  if (projected.files.length > 0) {
    await options.files(task, view.instruction, projected.files, 'write');
  }
}

async function recordText(
  options: ExternalPresentationOptions,
  task: ExternalTask,
  view: TurnView,
  event: Extract<ProviderEvent, { kind: 'text' }>,
  channel?: 'thinking',
): Promise<void> {
  const id = `${view.instruction}:${event.messageId ?? 'answer'}`;
  if (channel !== undefined) {
    view.thoughts.add(id);
  }
  const first = !view.messages.has(id);
  const body = `${view.messages.get(id) ?? ''}${event.text}`;
  view.messages.set(id, body);
  if (view.mode === 'process') {
    // 正文由会话自己的回复承载：这里只收正文里提到的文件，不发帧。
    if (event.done === true && channel === undefined) {
      await options.files(task, view.instruction, externalFilePaths(body));
    }
    return;
  }
  if (event.done === true) {
    if (channel === undefined) {
      await options.files(task, view.instruction, externalFilePaths(body));
    }
    await options.record(task, [
      externalMessageEvent(
        id,
        speakerOfTask(task, view.instruction),
        externalFileMessage(body),
        true,
        true,
        undefined,
        channel,
      ),
    ]);
  } else if (first) {
    await options.record(task, [
      externalMessageEvent(
        id,
        speakerOfTask(task, view.instruction),
        event.text,
        false,
        false,
        undefined,
        channel,
      ),
    ]);
  } else {
    options.emit(
      task,
      externalMessageEvent(
        id,
        speakerOfTask(task, view.instruction),
        event.text,
        false,
        false,
        undefined,
        channel,
      ),
    );
  }
}

async function settledFrames(
  options: ExternalPresentationOptions,
  task: ExternalTask,
  view: TurnView,
): Promise<AgentEvent[]> {
  const events = view.tools.finish(view.status);
  for (const [id, body] of view.messages) {
    if (!view.thoughts.has(id)) {
      await options.files(task, view.instruction, externalFilePaths(body));
    }
    if (view.mode === 'process') {
      continue;
    }
    events.push(
      externalMessageEvent(
        id,
        speakerOfTask(task, view.instruction),
        externalFileMessage(body),
        true,
        true,
        view.status,
        view.thoughts.has(id) ? 'thinking' : undefined,
      ),
    );
  }
  return events;
}

async function recordAccountingSafely(
  options: ExternalPresentationOptions,
  task: ExternalTask,
  view: TurnView,
): Promise<void> {
  try {
    await recordAccounting(options, task, view);
  } catch (error) {
    options.emit(task, {
      type: 'notice',
      level: 'warn',
      code: 'topos.external-agent.accounting-failed',
      message: `Agent 运行时已完成，但本次用量未能写入会话账本：${
        error instanceof Error ? error.message : String(error)
      }。`,
    });
  }
}

async function recordAccounting(
  options: ExternalPresentationOptions,
  task: ExternalTask,
  view: TurnView,
): Promise<void> {
  const reported = view.result?.usage;
  if (reported === undefined) {
    return;
  }
  const startedAt = view.startedAt ?? task.current?.at ?? task.createdAt;
  const finishedAt = view.finishedAt ?? task.updatedAt;
  const events: SessionEvent[] = [
    {
      type: 'run.model',
      runId: view.instruction,
      model: task.profile.model ?? task.profile.name,
      ...(task.profile.id ? { profileId: task.profile.id } : {}),
      at: startedAt,
    },
    {
      type: 'run.settled',
      runId: view.instruction,
      status: accountingStatusOf(view.status),
      usage: {
        inputTokens: Math.max(
          0,
          reported.inputTokens - reported.cachedInputTokens - reported.cacheWriteInputTokens,
        ),
        outputTokens: reported.outputTokens,
        cacheReadTokens: reported.cachedInputTokens,
        cacheWriteTokens: reported.cacheWriteInputTokens,
        turns: 1,
        wallMs: Math.max(0, finishedAt - startedAt),
      },
      steps: 1,
      at: finishedAt,
    },
  ];
  const owner = await options.openSession(task.workspaceId, task.ownerSessionId);
  await owner.log.append(events);
}

function accountingStatusOf(status: TurnView['status']): 'ok' | 'error' | 'interrupted' {
  if (status === 'completed') {
    return 'ok';
  }
  return status === 'cancelled' ? 'interrupted' : 'error';
}

function emitFailedPresentation(
  options: ExternalPresentationOptions,
  view: TurnView | undefined,
  task: ExternalTask,
  event: ProviderEvent,
): void {
  if (view === undefined) {
    return;
  }
  if (event.kind === 'error' && !view.messages.has(`${view.instruction}:error`)) {
    options.emit(
      task,
      externalMessageEvent(
        `${view.instruction}:error`,
        speakerOfTask(task, view.instruction),
        event.message,
        false,
      ),
    );
  }
  if (event.kind !== 'terminal' || event.status === 'completed') {
    return;
  }
  for (const [id, body] of view.messages) {
    options.emit(
      task,
      externalMessageEvent(
        id,
        speakerOfTask(task, view.instruction),
        externalFileMessage(body),
        true,
        true,
        event.status,
        view.thoughts.has(id) ? 'thinking' : undefined,
      ),
    );
  }
  options.emit(
    task,
    externalMessageEvent(
      `${view.instruction}:error`,
      speakerOfTask(task, view.instruction),
      '',
      true,
      false,
      event.status,
    ),
  );
}
