/**
 * **对话里 `@` 直接指挥外部 Agent**：认领、排队、停止与收场都在本插件里，平台只管回显、
 * 相位与它自己的会话队列。
 *
 * 一段对话可能同时挂着几个外部任务（接力交接），本插件按会话记一份 `ConversationRun`：
 * 所有任务都停下、所有提交都落定，才向平台报收场（`settled`），平台随之放行队列里的下一句。
 */
import { randomUUID } from 'node:crypto';

import type {
  PluginSessionInputClaim,
  PluginSessionInputContext,
  PluginSessionRef,
} from '@topos/plugin-node-api';

import { directMessageAuthorizer } from '../../authorization.js';
import type { AgentAddress } from '../../conversation.js';
import type { ProviderEvent } from '../../ports.js';
import type { ExternalTask } from '../../task-types.js';
import type { ExternalSessionInputContext } from './context.js';
import { prepareConversationInput, type ConversationInput } from './conversation-input.js';

interface ConversationRun {
  readonly ref: PluginSessionRef;
  readonly abort: AbortController;
  readonly tasks: Map<string, ExternalTask>;
  readonly jobs: Set<Promise<void>>;
  stopping?: Promise<void>;
  stopFinished?: boolean;
  failure?: { readonly message: string; readonly inputId: string | undefined };
  unsubscribe?: () => void;
}

/** 平台已在跑或还有积压时，这一句先交平台队列，放行时再认领。 */
function busy(context: PluginSessionInputContext): boolean {
  return context.phase === 'running' || context.phase === 'needs-input' || context.backlog;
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
  if (current.jobs.size > 0 || [...current.tasks.values()].some(activeTask)) {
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
    await Promise.all([...current.jobs]);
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

function track(
  scope: Conversations,
  ref: PluginSessionRef,
  existing: ConversationRun | undefined,
): ConversationRun {
  const current: ConversationRun =
    existing && !existing.abort.signal.aborted
      ? existing
      : { ref, abort: new AbortController(), tasks: new Map(), jobs: new Set() };
  scope.runs.set(ref.sessionId, current);
  current.unsubscribe?.();
  current.unsubscribe = scope.host.control.onStop(ref, () => stop(scope, current));
  return current;
}

async function execute(
  host: ExternalSessionInputContext,
  current: ConversationRun,
  input: PluginSessionInputContext['input'],
  prepared: ConversationInput,
  stopped?: Promise<void>,
): Promise<void> {
  await stopped;
  if (current.abort.signal.aborted) {
    return;
  }
  const runtime = host.runtime();
  await runtime.ready;
  const { owner, project, address } = prepared;
  await owner.log.append([
    {
      type: 'user.message',
      text: input.text,
      at: input.at,
      ...(input.inputId === undefined ? {} : { inputId: input.inputId }),
    },
  ]);
  const authorize = directMessageAuthorizer(
    async (request) => {
      await runtime.appendTaskEvent(request.task, {
        kind: 'authorization',
        at: Date.now(),
        data: {
          source: 'direct-user-mention',
          fingerprint: request.fingerprint,
          inputId: input.inputId,
        },
      });
    },
    current.abort.signal,
    input.preapproved,
  );
  const task = await runtime.submitConversation(
    {
      ownerSessionId: current.ref.sessionId,
      workspaceId: current.ref.workspaceId,
      agent: address.agent,
      project,
      text: address.text,
      inputId: input.inputId ?? input.id,
    },
    authorize,
    current.abort.signal,
  );
  rememberTask(current, task);
  if (current.abort.signal.aborted) {
    await runtime.cancelTask(task.id, current.ref.sessionId, current.ref.workspaceId);
  }
}

function noteFailure(
  scope: Conversations,
  current: ConversationRun,
  error: unknown,
  inputId: string,
): void {
  if (current.abort.signal.aborted || scope.runs.get(current.ref.sessionId) !== current) {
    return;
  }
  current.failure = { message: String(error), inputId };
  // 只推送：失败原因同时随相位一起报给平台，这一帧只是让在线客户端立刻看到。
  void scope.host.presenter
    ?.present(
      current.ref,
      [
        {
          type: 'notice',
          level: 'warn',
          code: 'external-agent.submit-failed',
          message: current.failure.message,
        },
      ],
      { delivery: 'live', runId: randomUUID() },
    )
    .catch(() => undefined);
}

function begin(
  scope: Conversations,
  context: PluginSessionInputContext,
  prepared: ConversationInput,
): void {
  const existing = scope.runs.get(context.session.sessionId);
  const current = track(scope, context.session, existing);
  const job = execute(scope.host, current, context.input, prepared, existing?.stopping)
    .catch((error: unknown) =>
      noteFailure(scope, current, error, context.input.inputId ?? context.input.id),
    )
    .finally(() => {
      current.jobs.delete(job);
      settle(scope, current);
    });
  current.jobs.add(job);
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
  return track(scope, ref, undefined);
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
    async claim(
      context: PluginSessionInputContext,
      address: AgentAddress,
    ): Promise<PluginSessionInputClaim> {
      const prepared = await prepareConversationInput(host, context, address);
      if (!context.fromQueue && !scope.runs.has(context.session.sessionId) && busy(context)) {
        return {
          kind: 'queued',
          state: { project: prepared.project, snapshot: { ...prepared.snapshot } },
        };
      }
      return { kind: 'claimed', start: () => begin(scope, context, prepared) };
    },
    observe: (task: ExternalTask, event?: ProviderEvent) => observe(scope, task, event),
    /** 插件收场：中止所有对话提交并等它们落定，不再向平台报相位。 */
    async quiesce(): Promise<void> {
      const active = [...scope.runs.values()];
      for (const state of active) {
        state.abort.abort();
      }
      await Promise.all(active.flatMap((state) => [...state.jobs]));
    },
  };
}
