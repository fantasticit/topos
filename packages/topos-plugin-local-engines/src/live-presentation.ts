import type { SessionContext } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { externalFilePaths } from './file-message.js';
import { externalTurnFooterEvent } from './conversation-message.js';
import { createProviderPresentation, providerEventThought } from './presentation.js';
import { isEngineProfile } from './engine/engines.js';
import type { ProviderEvent, ProviderResult } from './ports.js';
import type { ExternalTask, TaskEvent } from './task-types.js';

/**
 * 哪些任务的执行过程逐帧进处理记录、产出文件进资料库：模型优先绑定的引擎会话。整条会话归本插件，
 * 回复已是会话自己的 `assistant.message`，这里只呈现过程（工具、思考）与收正文里的文件、不再发
 * 发言帧，避免同一句出现两次。
 */
export function turnPresentationOf(task: ExternalTask): 'process' | undefined {
  return isEngineProfile(task.profile) ? 'process' : undefined;
}

interface TurnView {
  readonly instruction: string;
  readonly tools: ReturnType<typeof createProviderPresentation>;
  readonly messages: Map<string, string>;
  readonly thoughts: Set<string>;
  status: 'completed' | 'failed' | 'cancelled';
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
  const viewOf = (task: ExternalTask, instruction = task.current?.id ?? task.id) => {
    let view = turns.get(instruction);
    if (view === undefined) {
      view = {
        instruction,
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
      if (turnPresentationOf(task) === undefined || !isPresentationEvent(event)) {
        return;
      }
      const view = viewOf(task, event.instructionId);
      if (event.kind === 'input') {
        await options.record(task, [externalTurnFooterEvent(task, view.instruction)]);
        return;
      }
      if (event.kind === 'result') {
        view.status = (event.data as ProviderResult).status ?? 'failed';
        return;
      }
      await observeProvider(options, task, view, event.data as ProviderEvent);
    },
    async complete(task: ExternalTask) {
      if (turnPresentationOf(task) === undefined) {
        return;
      }
      const view = viewOf(task);
      await options.record(task, await settledFrames(options, task, view));
      options.forgetFiles?.(view.instruction);
      turns.delete(view.instruction);
    },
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
  await options.record(task, projected.events);
  if (projected.files.length > 0) {
    await options.files(task, view.instruction, projected.files, 'write');
  }
}

/** 正文由会话自己的回复承载：这里只累积正文，收正文里提到的文件，不发帧。 */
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
  const body = `${view.messages.get(id) ?? ''}${event.text}`;
  view.messages.set(id, body);
  if (event.done === true && channel === undefined) {
    await options.files(task, view.instruction, externalFilePaths(body));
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
  }
  return events;
}
