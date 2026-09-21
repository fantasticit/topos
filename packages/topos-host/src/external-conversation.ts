import { randomUUID } from 'node:crypto';
import { createServerJournal, type ServerJournal, type AgentEvent } from '@topos/core/protocol';
import {
  directMessageAuthorizer,
  parseAgentAddress,
  type ExternalTask,
  type ProviderEvent,
} from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import type { QueuedInput } from './types.js';
import { enabledCapabilitiesOf } from './run-host-tools.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { userTurnFrame } from './session-frames.js';
import { drainAfterRun } from './run-queue.js';
import { prepareConversationInput, type ConversationInput } from './external-conversation-input.js';
import { routeExternalInput } from './external-agent-session.js';

/** 固定引擎历史会话与当前对话的 @ 指令都在主模型校验之前路由。 */
export async function routeExternalUserInput(
  host: ToposHost,
  sessionId: string,
  input: QueuedInput,
  fromQueue: boolean,
): Promise<boolean> {
  return (
    (await routeExternalInput(host, sessionId, input)) ||
    routeConversationInput(host, sessionId, input, fromQueue)
  );
}

interface ConversationRun {
  readonly abort: AbortController;
  readonly tasks: Map<string, ExternalTask>;
  readonly journals: Map<string, ServerJournal>;
  readonly jobs: Set<Promise<void>>;
  readonly workspaceId: string;
  stopping?: Promise<void>;
  stopFinished?: boolean;
  failure?: string;
}
const runs = new WeakMap<ToposHost, Map<string, ConversationRun>>();

function states(host: ToposHost): Map<string, ConversationRun> {
  let value = runs.get(host);
  if (value === undefined) {
    value = new Map();
    runs.set(host, value);
  }
  return value;
}

export async function routeConversationInput(
  host: ToposHost,
  sessionId: string,
  input: QueuedInput,
  fromQueue: boolean,
): Promise<boolean> {
  const address = parseAgentAddress(input.text);
  if (address === undefined) {
    return false;
  }
  if (!(await enabledCapabilitiesOf(host)).has('external-agent')) {
    throw new Error('Agent 运行时插件已停用，请在插件中启用后重试。');
  }
  const prepared = await prepareConversationInput(host, sessionId, input, address);
  const submitted = {
    ...input,
    externalProject: prepared.project,
    externalInputSnapshot: prepared.snapshot,
  };
  const session = host.sessions.require(sessionId);
  const existing = states(host).get(sessionId);
  if (
    !fromQueue &&
    existing === undefined &&
    (session.phase === 'running' ||
      session.phase === 'needs-input' ||
      host.sessions.hasBacklog(sessionId))
  ) {
    host.sessions.enqueue(sessionId, submitted);
    host.emitQueue(sessionId);
    return true;
  }
  const current: ConversationRun =
    existing && !existing.abort.signal.aborted
      ? existing
      : {
          abort: new AbortController(),
          tasks: new Map(),
          journals: new Map(),
          jobs: new Set(),
          workspaceId: session.workspaceId,
        };
  states(host).set(sessionId, current);
  host.sessions.bindAbort(sessionId, () => {
    stopConversation(host, sessionId, current);
  });
  const job = executeConversation(host, sessionId, current, submitted, prepared, existing?.stopping)
    .catch((error: unknown) => {
      if (!current.abort.signal.aborted && states(host).get(sessionId) === current) {
        current.failure = String(error);
        const journal = createServerJournal({ runId: randomUUID() });
        host.emitFrame(
          sessionId,
          journal.event({
            type: 'notice',
            level: 'warn',
            code: 'external-agent.submit-failed',
            message: current.failure,
          }),
        );
      }
    })
    .finally(() => {
      current.jobs.delete(job);
      settleConversation(host, sessionId, current);
    });
  current.jobs.add(job);
  host.emitStatus(sessionId, 'running');
  return true;
}

async function executeConversation(
  host: ToposHost,
  sessionId: string,
  current: ConversationRun,
  input: QueuedInput,
  prepared: ConversationInput,
  stopped?: Promise<void>,
): Promise<void> {
  await stopped;
  if (current.abort.signal.aborted) {
    return;
  }
  const runtime = externalRuntimeFor(host);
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
  host.emitFrame(sessionId, userTurnFrame(input.text, input.at));
  const authorize = directMessageAuthorizer(
    async (request) => {
      await runtime.manager.options.journal.append(request.task, {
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
    input.preapproval !== undefined,
  );
  const task = await runtime.submitConversation(
    {
      ownerSessionId: sessionId,
      workspaceId: current.workspaceId,
      agent: address.agent,
      project,
      text: address.text,
      ...(input.inputId === undefined ? {} : { inputId: input.inputId }),
    },
    authorize,
    current.abort.signal,
  );
  rememberTask(current, task);
  if (current.abort.signal.aborted) {
    await runtime.manager.cancel(task.id, sessionId, current.workspaceId);
  }
}

function stopConversation(host: ToposHost, sessionId: string, current: ConversationRun): void {
  current.abort.abort();
  host.requests.dropSession(sessionId);
  current.stopping ??= (async () => {
    const manager = externalRuntimeFor(host).manager;
    await Promise.all(
      [...current.tasks.values()].filter(activeTask).map(async (task) => {
        await manager.cancel(task.id, sessionId, current.workspaceId);
        await manager.wait(task.id, sessionId, undefined, current.workspaceId);
      }),
    );
    await Promise.all([...current.jobs]);
  })();
  void current.stopping
    .finally(() => {
      current.stopFinished = true;
      settleConversation(host, sessionId, current);
    })
    .catch((error: unknown) => {
      if (states(host).get(sessionId) === current) {
        host.emitStatus(sessionId, 'idle', String(error));
      }
    });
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

function settleConversation(host: ToposHost, sessionId: string, current: ConversationRun): void {
  if (states(host).get(sessionId) !== current) {
    return;
  }
  if (current.stopping !== undefined && !current.stopFinished) {
    return;
  }
  if (current.jobs.size > 0 || [...current.tasks.values()].some(activeTask)) {
    return;
  }
  states(host).delete(sessionId);
  host.emitStatus(sessionId, 'idle', current.failure, current.abort.signal.aborted);
  drainAfterRun(host, sessionId);
}

export function emitConversationTask(
  host: ToposHost,
  task: ExternalTask,
  event?: ProviderEvent,
): void {
  if (task.delivery !== 'conversation') {
    return;
  }
  const state = states(host).get(task.ownerSessionId) ?? observeHandoffConversation(host, task);
  if (state === undefined || state.workspaceId !== task.workspaceId) {
    return;
  }
  rememberTask(state, task);
  if (event !== undefined) {
    return;
  }
  if (task.status === 'failed' && task.error !== undefined) {
    state.failure = task.error;
  }
  if (host.requests.list(task.ownerSessionId).length === 0 && activeTask(task)) {
    host.emitStatus(task.ownerSessionId, 'running');
  }
  settleConversation(host, task.ownerSessionId, state);
}

/** 用户在恢复后的对话明确继续交接时，重新挂上展示与停止通道。 */
function observeHandoffConversation(
  host: ToposHost,
  task: ExternalTask,
): ConversationRun | undefined {
  if (
    !(task.current?.chain || task.queue.some((instruction) => instruction.chain)) ||
    host.sessions.get(task.ownerSessionId)?.workspaceId !== task.workspaceId
  ) {
    return undefined;
  }
  const state: ConversationRun = {
    abort: new AbortController(),
    tasks: new Map(),
    journals: new Map(),
    jobs: new Set(),
    workspaceId: task.workspaceId,
  };
  states(host).set(task.ownerSessionId, state);
  host.sessions.bindAbort(task.ownerSessionId, () =>
    stopConversation(host, task.ownerSessionId, state),
  );
  return state;
}

/**
 * **成员任务的帧账本。** 与 `runs` 分开的理由见 `emitConversationFrame`：那一份挂在
 * 「用户 @ 出来的那一次对话提交」上，成员任务从来不产生那样一次提交，于是借不到它。
 *
 * 键与那一份一样是**本轮指令的标识**：序号由服务端按运行计数，各轮各数各的。
 */
const memberJournals = new WeakMap<ToposHost, Map<string, ServerJournal>>();

function journalFor(store: Map<string, ServerJournal>, runId: string): ServerJournal {
  let journal = store.get(runId);
  if (journal === undefined) {
    journal = createServerJournal({ runId });
    store.set(runId, journal);
  }
  return journal;
}

/**
 * **成员派出来的那条任务，它的帧账本挂在宿主上，不挂在某一次对话提交上。**
 *
 * 这是「team 里看不见成员在干什么」的根因所在（实测取证见
 * `openspec/changes/topos-team-external-convergence/design.md` 新增的那一节）：
 * `states(host)` **只有 `routeConversationInput` 一个写入点**，而它要求用户在这条会话里
 * 亲手 `@` 了某位外部 Agent。团队派活从不走那条路，于是那张表上永远没有团长这条会话，
 * 下面那道闸把成员的**每一帧**当场丢掉。
 *
 * 实测字节：团长会话 `47161a2a…/events-00000.jsonl` 共 9839 条，其中 **9195 条**是
 * `topos.external-agent.frame`——成员的思考与命令**已经落盘**（`record()` 先写日志、
 * 后 `emit()`），只是一帧都没上屏。同一条日志里 `work.injected` 走的是
 * `emitWork` 那条**不带这道闸**的出口，30 条全都上了屏——用户看得见「任务列表」、
 * 看不见思考，正是这道闸的形状。
 *
 * **只对成员任务放行，不是把闸拆了。** `@` 出来的那条路照旧要有对话状态：那张表还管着
 * 中止、排队与收场（`settleConversation`），绕过它会让一条已经收场的对话又冒出帧来。
 */
function memberFrameStore(host: ToposHost): Map<string, ServerJournal> {
  let value = memberJournals.get(host);
  if (value === undefined) {
    value = new Map();
    memberJournals.set(host, value);
  }
  return value;
}

/** 展示帧由外部呈现器生成，原始工具过程不会被当作主模型工具调用重新执行。 */
export function emitConversationFrame(
  host: ToposHost,
  task: ExternalTask,
  event: AgentEvent,
): void {
  const id = task.current?.id ?? task.id;
  if (task.origin === 'member') {
    host.emitFrame(task.ownerSessionId, journalFor(memberFrameStore(host), id).event(event));
    return;
  }
  const state = states(host).get(task.ownerSessionId);
  if (!state || state.workspaceId !== task.workspaceId) {
    return;
  }
  host.emitFrame(task.ownerSessionId, journalFor(state.journals, id).event(event));
}

export async function abortConversationSubmissions(host: ToposHost): Promise<void> {
  const active = [...states(host).entries()];
  for (const [sessionId, state] of active) {
    state.abort.abort();
    host.requests.dropSession(sessionId);
  }
  await Promise.all(active.flatMap(([, state]) => [...state.jobs]));
}
