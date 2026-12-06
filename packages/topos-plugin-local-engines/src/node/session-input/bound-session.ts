/**
 * **引擎会话的按轮认领**：点了本插件引擎行的一句（以及旧的整会话持有会话里的每一句）由本插件
 * 认领，只接这一句；这一轮收场时交还平台（`settled`），下一句可能交给主模型或别的引擎。
 *
 * 认领分两段：认领时就在提交锁内备好交付文本（引用副本、绑定校验），平台回显并切
 * running 之后才 `start` 确认送出——任何一段失败，用户那句话都还在提交方手里，不会被
 * 吞掉；重复认领时平台只调 `abandon`，准备好的这一句原样作废、锁随之释放。
 */
import type { InputRequest } from '@topos/core';
import type { PluginSessionEngineSelection } from '@topos/plugin-contract';
import type {
  PluginSessionInputClaim,
  PluginSessionInputContext,
  PluginSessionPhaseOptions,
  PluginSessionRef,
  PluginSessionSettlement,
} from '@topos/plugin-node-api';
import type { AgentEvent } from '@topos/core/protocol';

import { engineTaskAuthorizer } from '../../engine/engine-consent.js';
import { runExternalSubmissionExclusive } from '../../direct.js';
import type { ProviderEvent } from '../../ports.js';
import {
  createProviderPresentation,
  providerEventThought,
  type ProviderPresentation,
} from '../../presentation.js';
import { turnPresentationOf } from '../../live-presentation.js';
import { readExternalBinding, type ExternalSessionBinding } from '../../session-binding.js';
import type { AuthorizeTask, ExternalTask } from '../../task-types.js';
import { presentationRunOf, rememberTurnRun } from '../../turn-runs.js';
import type { ExternalSessionInputContext } from './context.js';
import { retargetEnginePermission, routedEngineBinding } from './engine-bind.js';
import { steerEngineSession, type EngineSteering } from './engine-steer.js';
import { prepareExternalInputReferences } from './input-references.js';

export const CANCELLED_SUBMISSION = '提交已取消，请重新发送指令。';

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

interface Submission {
  readonly execution: Promise<void>;
  readonly confirm: () => void;
  readonly reject: (error: unknown) => void;
}

interface BoundSessions {
  readonly host: ExternalSessionInputContext;
  readonly controllers: Map<string, AbortController>;
  readonly stops: Map<string, Promise<void>>;
  readonly unsubscribes: Map<string, () => void>;
  readonly presentations: Map<string, ProviderPresentation>;
  /** 插话（`engine-steer.ts`）：这一轮进行中用户插的那一句交给正在跑的原生会话。 */
  readonly steering: EngineSteering;
}

/**
 * 「有没有绑定」必须与召唤切换共用同一把锁。否则切换执行 clear → bind 的间隙里，一句输入
 * 会把“暂时没有”当成最终结论并落到主模型。这里只在锁内取得快照；后续提交会用
 * expectedBinding 再校验，切换若发生在两者之间会明确拒绝这一句。
 */
export function bindingForRoutedInput(
  host: ExternalSessionInputContext,
  session: PluginSessionRef,
  engine?: PluginSessionEngineSelection,
): Promise<ExternalSessionBinding | undefined> {
  const scope = { userId: host.userId, workspaceId: session.workspaceId };
  return runExternalSubmissionExclusive(
    host.docs,
    scope.userId,
    session.sessionId,
    scope.workspaceId,
    async () =>
      routedEngineBinding(
        host,
        session,
        await readExternalBinding(host.docs, session.sessionId, scope),
        engine,
      ),
  );
}

async function startSubmission(
  host: ExternalSessionInputContext,
  context: PluginSessionInputContext,
  authorize: AuthorizeTask,
  controller: AbortController,
  waitForStop: Promise<void> | undefined,
  expectedBinding: ExternalSessionBinding,
): Promise<Submission> {
  const prepared = deferred<void>();
  const confirmed = deferred<void>();
  const runtime = host.runtime();
  const { sessionId, workspaceId } = context.session;
  const execute = async (): Promise<void> => {
    await waitForStop;
    await runtime.submit(
      sessionId,
      workspaceId,
      async () => {
        const owner = await runtime.openSession(workspaceId, sessionId);
        const value = await prepareExternalInputReferences(owner, context.input.text, {
          userId: host.userId,
          files: host.files,
          transformInput: (text) => context.transformInput(text),
        });
        if (controller.signal.aborted) {
          throw new Error(CANCELLED_SUBMISSION);
        }
        prepared.resolve();
        await confirmed.promise;
        await retargetEnginePermission(host, context.session, context.input.engine);
        return {
          deliveredText: value.deliveredText,
          sourceText: context.input.text,
          ...(context.input.persona === undefined ? {} : { persona: context.input.persona }),
          ...(context.input.context === undefined ? {} : { context: context.input.context }),
        };
      },
      authorize,
      controller.signal,
      context.input.inputId ?? context.input.id,
      expectedBinding,
    );
  };
  const execution = execute().catch((error: unknown) => {
    prepared.reject(error);
    throw error;
  });
  void execution.catch(() => undefined);
  try {
    await prepared.promise;
  } catch (error) {
    confirmed.resolve();
    throw error;
  }
  return {
    execution,
    confirm: () => confirmed.resolve(),
    reject: (error: unknown) => confirmed.reject(error),
  };
}

function controllerOf(scope: BoundSessions, sessionId: string): AbortController {
  let controller = scope.controllers.get(sessionId);
  if (controller === undefined || controller.signal.aborted) {
    controller = new AbortController();
    scope.controllers.set(sessionId, controller);
  }
  return controller;
}

/**
 * 用户按停：中止这条会话在途的提交，并取消、等待它绑定的那条外部任务。
 *
 * 任务一取消就落盘为 `cancelled`，原生回合却可能还在收尾（中断请求、进程退出）。这期间相位不回
 * 空闲（{@link observeBound} 见 `stops` 里有这条会话就不报空闲），等运行时确认这一轮真正结束后
 * 再按最新任务状态补报一次——否则下一句会撞上还没退出的原生进程。
 */
function stopSession(scope: BoundSessions, session: PluginSessionRef): void {
  const { host } = scope;
  scope.controllers.get(session.sessionId)?.abort();
  let settled: ExternalTask | undefined;
  const stopped = readExternalBinding(host.docs, session.sessionId, {
    userId: host.userId,
    workspaceId: session.workspaceId,
  }).then(async (current) => {
    if (current?.taskId !== undefined) {
      const runtime = host.runtime();
      await runtime.cancelTask(current.taskId, session.sessionId);
      settled = await runtime.waitTask(current.taskId, session.sessionId);
    }
  });
  scope.stops.set(session.sessionId, stopped);
  void stopped
    .catch((error: unknown) => {
      host.whileOwned(session, () =>
        host.control.setPhase(session, 'idle', { error: String(error) }),
      );
    })
    .finally(() => {
      if (scope.stops.get(session.sessionId) !== stopped) {
        return;
      }
      scope.stops.delete(session.sessionId);
      // 停止期间又认领了新的一句：相位由那一句驱动，这里不再补报旧任务的终态。
      const next = scope.controllers.get(session.sessionId);
      if (settled !== undefined && (next === undefined || next.signal.aborted)) {
        observeBound(scope, settled);
      }
    });
}

function listenForStop(scope: BoundSessions, session: PluginSessionRef): void {
  scope.unsubscribes.get(session.sessionId)?.();
  scope.unsubscribes.set(
    session.sessionId,
    scope.host.control.onStop(session, () => stopSession(scope, session)),
  );
}

async function claimBound(
  scope: BoundSessions,
  context: PluginSessionInputContext,
  binding: ExternalSessionBinding,
): Promise<PluginSessionInputClaim> {
  const { host } = scope;
  const session = context.session;
  await host.runtime().ready;
  const controller = controllerOf(scope, session.sessionId);
  const ask = async (request: InputRequest) => {
    if (context.input.preapproved) {
      return { outcome: 'unavailable' as const };
    }
    return host.ask(session, request);
  };
  // 模型优先绑定按「引擎 × 工作区 × 档位」授权一次。
  const authorize = engineTaskAuthorizer(
    ask,
    { docs: host.docs, userId: host.userId, workspaceId: session.workspaceId },
    controller.signal,
  );
  const submission = await startSubmission(
    host,
    context,
    authorize,
    controller,
    scope.stops.get(session.sessionId),
    binding,
  );
  return {
    kind: 'claimed',
    // 按轮认领：只接这一句，不持有会话；这一轮收场时 `settleTurn` 交还平台。
    abandon: (reason) => submission.reject(reason),
    // 这一轮进行中的插话交给正在跑的原生会话；接不住即答不收，平台退回排队。
    steer: (input) => steerEngineSession(host, scope.steering, session, input),
    start() {
      rememberTurnRun(
        session.sessionId,
        context.input.inputId ?? context.input.id,
        context.turn.runId,
      );
      listenForStop(scope, session);
      // 这一轮的会话工具访问据它决定给不给（`engine-tools.ts`）。
      host.markUnattended(session.sessionId, context.input.preapproved);
      if (controller.signal.aborted) {
        submission.reject(new Error(CANCELLED_SUBMISSION));
        settleTurn(host, session, { cancelled: true }, 'interrupted');
        return;
      }
      submission.confirm();
      void submission.execution.catch((error: unknown) => {
        if (!controller.signal.aborted) {
          settleTurn(
            host,
            session,
            { error: String(error), failedInputId: context.input.id },
            'error',
          );
        }
      });
    },
  };
}

/**
 * 这一轮收场：先把相位落回空闲（带失败或中止），再交还平台——平台据此记运行收场、发结束帧并放行
 * 排着的下一句（可能交给主模型）。已不持有（平台收回、插件排空）就不动相位、不交还。
 *
 * 这一句的值守记录无论是否还持有都在这里忘掉，且先于交还：平台放行的下一句会重新记自己的那一格。
 */
function settleTurn(
  host: ExternalSessionInputContext,
  session: PluginSessionRef,
  phase: PluginSessionPhaseOptions,
  status: PluginSessionSettlement['status'],
): void {
  host.forgetUnattended(session.sessionId);
  host.whileOwned(session, () => {
    host.control.setPhase(session, 'idle', phase);
    void host.control.settled(session, { status }).catch(() => undefined);
  });
}

function settlementOf(status: ExternalTask['status']): PluginSessionSettlement['status'] {
  if (status === 'completed') {
    return 'ok';
  }
  return status === 'failed' ? 'error' : 'interrupted';
}

/** 空快照不构成正文增量，完成事实仍须封存已有通道。 */
function textFrames(
  event: Extract<ProviderEvent, { kind: 'text' }>,
  instructionId: string,
): AgentEvent[] {
  const events: AgentEvent[] = [];
  if (event.text) {
    events.push({
      type: 'message.delta',
      channel: 'answer',
      text: event.text,
      messageId: instructionId,
    });
  }
  if (event.done) {
    events.push({ type: 'message.end', channel: 'answer', messageId: instructionId });
  }
  return events;
}

/**
 * 工具过程帧。引擎会话的工具帧由会话呈现状态机落盘并推送（`live-presentation.ts`，处理记录
 * 刷新后仍在），这里不再另推一份；召唤与同伴的绑定仍只在这里实时推送。
 */
function toolFrames(
  scope: BoundSessions,
  task: ExternalTask,
  instructionId: string,
  event: ProviderEvent,
): AgentEvent[] {
  if (turnPresentationOf(task) !== undefined) {
    return [];
  }
  let presentation = scope.presentations.get(instructionId);
  if (presentation === undefined) {
    presentation = createProviderPresentation(task.profile.provider, instructionId);
    scope.presentations.set(instructionId, presentation);
  }
  return presentation.project(event).events;
}

/** 复用提供方呈现器，工具状态以指令隔离，终态统一封存并释放。 */
function providerFrames(
  scope: BoundSessions,
  task: ExternalTask,
  instructionId: string,
  event: ProviderEvent | undefined,
): AgentEvent[] {
  if (event?.kind === 'text') {
    return textFrames(event, instructionId);
  }
  if (event?.kind === 'terminal') {
    const tools = scope.presentations.get(instructionId)?.finish(event.status) ?? [];
    scope.presentations.delete(instructionId);
    return [
      ...tools,
      { type: 'message.end', channel: 'reasoning', messageId: instructionId },
      { type: 'message.end', channel: 'answer', messageId: instructionId },
    ];
  }
  if (event?.kind !== 'observation' && event?.kind !== 'tool' && event?.kind !== 'thinking') {
    return [];
  }
  const events = toolFrames(scope, task, instructionId, event);
  const thought = providerEventThought(event);
  if (thought) {
    events.push({
      type: 'message.delta',
      channel: 'reasoning',
      text: thought,
      messageId: instructionId,
    });
  }
  return events;
}

/**
 * 固定引擎会话的任务状态 → 平台相位、公开队列与实时回复帧。会话不在这台宿主上（或被
 * 别的插件、平台占着）时只推帧不改相位：帧本来就只送给订着那条会话的客户端。
 */
function observeBound(scope: BoundSessions, task: ExternalTask, event?: ProviderEvent): void {
  const { host } = scope;
  const session = { sessionId: task.sessionId, workspaceId: task.workspaceId };
  const instructionId = task.current?.id ?? task.id;
  const frames = providerFrames(scope, task, instructionId, event);
  if (frames.length > 0) {
    void host.presenter
      ?.present(session, frames, {
        delivery: 'live',
        runId: presentationRunOf(task, instructionId),
      })
      .catch(() => undefined);
  }
  if (event !== undefined) {
    return;
  }
  // 收场的任务只交还本插件此刻持有的那一轮，不为了报一次空闲再把会话接管回来。
  const terminal = !ACTIVE.has(task.status);
  if (terminal ? !host.owns(session) : !host.hold(session)) {
    if (terminal) {
      // 平台已收回认领：不交还，但这一句的值守记录同样要忘掉（与 `settleTurn` 一致）。
      host.forgetUnattended(session.sessionId);
    }
    return;
  }
  // 按轮执行不用任务自己的队接后来的话（忙时交平台排队）：队列交还平台，界面与队列操作都落在
  // 平台那一份上；同时撤掉重启后为旧的持有会话报过的那份快照。
  host.control.publishQueue(session, undefined);
  if (task.status === 'running' || task.status === 'queued') {
    // 审批卡停着时不把相位改回运行中，否则卡片会被状态覆盖；卡片收起时由申请方切回。
    if (!host.asking(session.sessionId)) {
      host.control.setPhase(session, task.status);
    }
  } else if (task.status !== 'awaiting-authorization' && !scope.stops.has(session.sessionId)) {
    // 停止期间不报空闲：原生回合确认结束后由 `stopSession` 按最新任务补报。
    const failed = task.status === 'failed' ? task.lastInstruction : undefined;
    settleTurn(
      host,
      session,
      {
        error: task.error,
        failedInputId: failed?.inputId,
        failedInputText: failed?.queueEdited === true ? failed.text : undefined,
        cancelled: task.status === 'cancelled',
      },
      settlementOf(task.status),
    );
  }
}

/** 还没收场的任务状态（含等授权）：这时可以接管会话来报相位。 */
const ACTIVE: ReadonlySet<ExternalTask['status']> = new Set([
  'running',
  'queued',
  'awaiting-authorization',
]);

export function createBoundSessionInputs(
  host: ExternalSessionInputContext,
  steering: EngineSteering,
) {
  const scope: BoundSessions = {
    host,
    controllers: new Map(),
    stops: new Map(),
    unsubscribes: new Map(),
    presentations: new Map(),
    steering,
  };
  return {
    claim: (context: PluginSessionInputContext, binding: ExternalSessionBinding) =>
      claimBound(scope, context, binding),
    observe: (task: ExternalTask, event?: ProviderEvent) => observeBound(scope, task, event),
  };
}
