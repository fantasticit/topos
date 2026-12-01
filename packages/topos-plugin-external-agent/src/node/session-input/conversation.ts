/**
 * **对话任务的收场**：交接（消息工具接力）与团队成员在一段对话里挂上的外部任务，停止与收场都在
 * 本插件里，平台只管相位与它自己的会话队列。对话里 `@` 直接调度的入口已删（D01），这里不再认领
 * 用户输入，只跟踪恢复后明确继续交接的那些任务。
 *
 * 一段对话可能同时挂着几个外部任务（接力交接），本插件按会话记一份 `ConversationRun`：
 * 所有任务都停下，才向平台报收场（`settled`），平台随之放行队列里的下一句。
 */
import type { PluginSessionRef } from '@topos/plugin-node-api';

import type { ProviderEvent } from '../../ports.js';
import type { ExternalTask } from '../../task-types.js';
import type { ExternalSessionInputContext } from './context.js';

interface ConversationRun {
  readonly ref: PluginSessionRef;
  readonly abort: AbortController;
  readonly tasks: Map<string, ExternalTask>;
  stopping?: Promise<void>;
  stopFinished?: boolean;
  failure?: { readonly message: string; readonly inputId: string | undefined };
  unsubscribe?: () => void;
}

function activeTask(task: ExternalTask): boolean {
  return (
    ['running', 'queued', 'awaiting-authorization'].includes(task.status) ||
    (task.status === 'completed' &&
      !task.handoffsPaused &&
      (task.handoffs?.some(
        (entry) => entry.status === 'pending' || entry.status === 'dispatching',
      ) ??
        false))
  );
}

function rememberTask(state: ConversationRun, task: ExternalTask): void {
  if ((state.tasks.get(task.id)?.revision ?? 0) <= task.revision) {
    state.tasks.set(task.id, task);
  }
}

interface Conversations {
  readonly host: ExternalSessionInputContext;
  readonly runs: Map<string, ConversationRun>;
}

function settle({ host, runs }: Conversations, current: ConversationRun): void {
  if (runs.get(current.ref.sessionId) !== current) {
    return;
  }
  if (current.stopping !== undefined && !current.stopFinished) {
    return;
  }
  if ([...current.tasks.values()].some(activeTask)) {
    return;
  }
  runs.delete(current.ref.sessionId);
  current.unsubscribe?.();
  host.whileOwned(current.ref, () => {
    host.control.setPhase(current.ref, 'idle', {
      error: current.failure?.message,
      ...(current.failure?.inputId === undefined ? {} : { failedInputId: current.failure.inputId }),
      cancelled: current.abort.signal.aborted,
    });
    host.control.settled(current.ref);
  });
}

function stop(scope: Conversations, current: ConversationRun): void {
  const { host, runs } = scope;
  current.abort.abort();
  current.stopping ??= (async () => {
    const runtime = host.runtime();
    await Promise.all(
      [...current.tasks.values()].filter(activeTask).map(async (task) => {
        await runtime.cancelTask(task.id, current.ref.sessionId, current.ref.workspaceId);
        await runtime.waitTask(task.id, current.ref.sessionId, undefined, current.ref.workspaceId);
      }),
    );
  })();
  void current.stopping
    .finally(() => {
      current.stopFinished = true;
      settle(scope, current);
    })
    .catch((error: unknown) => {
      if (runs.get(current.ref.sessionId) === current) {
        host.whileOwned(current.ref, () =>
          host.control.setPhase(current.ref, 'idle', { error: String(error) }),
        );
      }
    });
}

function track(scope: Conversations, ref: PluginSessionRef): ConversationRun {
  const current: ConversationRun = { ref, abort: new AbortController(), tasks: new Map() };
  scope.runs.set(ref.sessionId, current);
  current.unsubscribe = scope.host.control.onStop(ref, () => stop(scope, current));
  return current;
}

/** 恢复后的对话明确继续交接时，接管会话并重新挂上停止通道。 */
function observeHandoff(scope: Conversations, task: ExternalTask): ConversationRun | undefined {
  const ref = { sessionId: task.ownerSessionId, workspaceId: task.workspaceId };
  if (
    !(task.current?.chain || task.queue.some((instruction) => instruction.chain)) ||
    !scope.host.hold(ref)
  ) {
    return undefined;
  }
  return track(scope, ref);
}

function observe(scope: Conversations, task: ExternalTask, event?: ProviderEvent): void {
  const { host } = scope;
  if (task.delivery !== 'conversation') {
    return;
  }
  const state = scope.runs.get(task.ownerSessionId) ?? observeHandoff(scope, task);
  if (state === undefined || state.ref.workspaceId !== task.workspaceId) {
    return;
  }
  rememberTask(state, task);
  if (event !== undefined) {
    return;
  }
  if (task.status === 'failed' && task.error !== undefined) {
    state.failure = { message: task.error, inputId: task.lastInstruction?.inputId };
  }
  if (!host.asking(task.ownerSessionId) && activeTask(task)) {
    host.whileOwned(state.ref, () => host.control.setPhase(state.ref, 'running'));
  }
  settle(scope, state);
}

export function createConversationInputs(host: ExternalSessionInputContext) {
  const scope: Conversations = { host, runs: new Map() };
  return {
    observe: (task: ExternalTask, event?: ProviderEvent) => observe(scope, task, event),
    /** 插件收场：中止所有对话的跟踪，不再向平台报相位。 */
    async quiesce(): Promise<void> {
      for (const state of scope.runs.values()) {
        state.abort.abort();
      }
    },
  };
}
