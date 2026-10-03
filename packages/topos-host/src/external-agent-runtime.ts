import { isProcessAlive } from './process-alive.js';
import { handoffAuthorizer } from './external-handoff-approval.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openSessionContext, type AgentEvent, type SessionContext } from '@topos/core';
import { createServerJournal, type ServerJournal } from '@topos/core/protocol';
import {
  createExternalService,
  createExternalMonitor,
  externalMessageEvent,
  createExternalRecovery,
  cleanupExternalResources,
  disposeExternalPool,
  restoreTurnSummaries,
  sessionCacheKey,
  createExternalAdapters,
  createDirectSubmitter,
  createConversationSubmitter,
  checkExternalProfile,
  recordExternalCheck,
  recordExternalSuccess,
  readExternalConfig,
  type ExternalTask,
  type ProviderEvent,
  type ConversationCommand,
} from '@topos/plugin-external-agent';
import {
  createNodeWorkspaceManager,
  openConfiguredMessageBridge,
  resolveExternalProgram,
} from '@topos/plugin-external-agent/node';
import { createNodeProcessSupervisor } from '@topos/plugin-node-api/node';
import type { ToposHost } from './host.js';
import { setExternalQueue } from './external-agent-queue.js';
import {
  emitConversationTask,
  emitConversationFrame,
  abortConversationSubmissions,
} from './external-conversation.js';
import { createExternalPresentation } from './external-presentation.js';
import { readExternalHistory } from './external-presentation-recovery.js';
import type { MemberTaskRunner } from './member-external-delegate.js';

const runtimes = new WeakMap<ToposHost, ReturnType<typeof createRuntime>>();
export function externalRuntimeFor(host: ToposHost) {
  let runtime = runtimes.get(host);
  if (runtime === undefined) {
    runtime = createRuntime(host);
    runtimes.set(host, runtime);
  }
  return runtime;
}
export async function closeExternalRuntime(host: ToposHost): Promise<void> {
  await runtimes.get(host)?.close();
}

/** 同步销毁宿主时启动外部运行器清理，并保留失败日志。 */
export function disposeExternalRuntime(host: ToposHost): void {
  void closeExternalRuntime(host).catch((error) =>
    process.stderr.write(`外部运行器清理失败：${String(error)}\n`),
  );
}

/**
 * **团队成员那条路的执行通道**：派一次外部任务，等它收场，把结论交回去。
 *
 * 与 `@` 出来的外部 Agent 走的是**同一个 manager、同一套任务账**——turns、usage、logs、
 * git diff、执行卡与详情弹窗因此一份都不用重写。两处的差别只在入口：那边由用户当场授权，
 * 这边的边界是他事先在 Agent 档案里定死的档位，随 `access` 传下去。
 *
 * **授权回调恒真不是自动放行**：能不能派、派给谁、能做到什么份上，在这一步之前已经由
 * 团队名单与 `access` 定死；`authorize` 那道闸问的是"用户点没点过同意"，而组建团队、
 * 给成员配 Agent 与档位时他点过了。
 *
 * 结论从**任务自己的结果 blob** 取，不从 `ExternalTurnSummary.text` 读（那是**指令**），
 * 也不从收件箱读——收件箱属于「@ 出来的那条路」，团长的每一步都会把它读空并删掉，
 * 详见 `memberTaskRunnerOf` 里那段注释与
 * `openspec/changes/topos-team-external-convergence/diagnosis-team-dispatch.md`。
 */
/** 三家的执行体，**一份池子**：`@` 出来的外部 Agent 与团队成员共用它，收场也共用。 */
export function memberTaskRunnerOf(
  manager: ReturnType<typeof createExternalService>['manager'],
): (ownerSessionId: string, workspaceId: string) => MemberTaskRunner {
  return (ownerSessionId, workspaceId) => async (request) => {
    const task = await manager.dispatch(
      {
        profile: {
          id: request.profile.id,
          name: request.profile.name,
          provider: request.profile.provider,
          command: request.profile.command,
          enabled: true,
          ...(request.profile.model === undefined ? {} : { model: request.profile.model }),
          ...(request.profile.effort === undefined ? {} : { effort: request.profile.effort }),
        },
        text: request.text,
        project: request.project,
        access: request.access,
        delivery: request.delivery,
        /*
         * **说清这条任务是谁派的。**
         *
         * 少了这一格，它在团长自己的对话面上与一条 `@` 出来的外部任务完全同形，而团长
         * 手里正好装着 `external_agent_cancel`——实测两次，任务起跑 5 秒与 18 秒后被团长
         * 当成「重复派发」停掉，成员那一侧收到的是「这一轮被中断」。带上它之后，
         * 这条任务既不进团长的收件箱，也不接受他那张工具面上的任何动作。
         */
        origin: 'member',
        /*
         * **这一段属于谁。** `origin` 只答"谁派的"，它管的是收窄；界面还要答"挂在哪位
         * 成员名下"——同一个 Agent 产品上并行跑着的两位成员，少了这一格在屏幕上是
         * 同一个人（见 `ExternalTask.member`）。
         */
        member: request.member,
        ownerSessionId,
        sessionId: `member-${randomUUID()}`,
        workspaceId,
      },
      async () => true,
    );
    /*
     * **D5：名册信号一到就去掐外部任务。**
     *
     * 只把信号交给 `wait` 是不够的——那只让**等待**返回，而外部那个进程还在用户机器上
     * 跑着，改着文件、烧着配额，团队看板上那一位却已经显示"已停止"。进程的主人只有一个，
     * 掐它的入口也只能有一个。
     *
     * **掐不动不许把这一轮拖下水**：任务可能已经自己收场了，那时 `cancel` 会抛
     * "任务已结束"。成员那一侧要的是"停下来"，而它已经停了。
     */
    const stop = (): void => {
      void manager.cancel(task.id, ownerSessionId).catch(() => undefined);
    };
    request.signal.addEventListener('abort', stop, { once: true });
    if (request.signal.aborted) {
      stop();
    }
    let settled;
    try {
      settled = await manager.wait(task.id, ownerSessionId, request.signal);
    } finally {
      request.signal.removeEventListener('abort', stop);
    }
    /*
     * **结论从任务自己身上取，不从团长的收件箱取。**
     *
     * 收件箱是「@ 出来的那条路把结论送回用户对话」的专用通道：`finish()` 写完它，紧接着
     * 就调 `resultReady`，而后者把整个收件箱读空、写进团长的会话日志、然后删掉那份 doc,
     * 之后才落终态。等 `wait` 返回再去读，读到的**必然**是空——这不是竞态，是确定顺序。
     * 实测两次：结论 2469 与 2839 字，30–40 毫秒后团队看板上写的是「没有交回结论」。
     *
     * `settled.result` 指的是 `finish()` 写收件箱时用的**同一份字节**，不是另开一条流。
     */
    return {
      status: settled.status,
      text: settled.result === undefined ? '' : await manager.options.journal.text(settled.result),
      ...(settled.error === undefined ? {} : { error: settled.error }),
    };
  };
}

function createRuntime(host: ToposHost) {
  const supervisor =
    host.processSupervisor ??
    createNodeProcessSupervisor({ resolveProgram: resolveExternalProgram });
  const env = externalEnvironment(host);
  const sessions = new Map<string, Promise<SessionContext>>();
  const workJournals = new Map<string, ServerJournal>();
  const taskJournals = new Map<string, ServerJournal>();
  const openSession = sessionOpener(host, sessions);
  /*
   * **一份执行体，两条消费路径。**
   *
   * 对话里被 @ 出来的外部 Agent 走 `service`；团队里那位交给本机命令行的成员走
   * `agent-delegate.ts`。两边共用同一份进程监督器与同一批 adapter，于是宿主收场时
   * `supervisor.dispose()` 收得干净——各造一份的话，成员起的那些进程没有任何人认得。
   */
  const adapters = createExternalAdapters(supervisor, env);
  const monitor = createExternalMonitor(
    host.lifecycleId,
    (workspaceId) => service.manager.repository.list(undefined, workspaceId),
    (workspaceId, version) => host.emitExternalMonitor(workspaceId, version),
  );
  const presentation = createExternalPresentation({
    openSession,
    emit: (task, event) => emitConversationFrame(host, task, event),
  });
  const service = createExternalService({
    context: host.process,
    userId: host.userId,
    lifecycleId: host.lifecycleId,
    pid: host.pid,
    ownerAlive: isProcessAlive,
    workspace: createNodeWorkspaceManager({
      root: path.join(host.process.home, 'external-agent', 'worktrees'),
      docs: host.process.docs,
      supervisor,
      env,
    }),
    adapters,
    bridgeFactory: (handler) => openConfiguredMessageBridge(handler, env),
    authorizeHandoff: handoffAuthorizer(host),
    publishedMessage: publishedMessageEmitter(host),
    openSession,
    observeExecution: presentation.observe,
    resultReady: presentation.complete,
    emitWork(task) {
      let journal = workJournals.get(task.ownerSessionId);
      if (journal === undefined) {
        journal = createServerJournal({ runId: randomUUID() });
        workJournals.set(task.ownerSessionId, journal);
      }
      const target = journal;
      return (event) => host.emitFrame(task.ownerSessionId, target.event(event));
    },
    notify: (task, event) => {
      monitor.record(task);
      if (
        task.delivery === 'conversation' &&
        (event?.kind === 'error' || event?.kind === 'terminal')
      ) {
        presentation.failed(task, event);
      }
      emitExternalTask(host, taskJournals, task, event);
    },
    audit: (task, action, outcome) => auditExternalTask(host, task, action, outcome),
  });
  const profiles = async () => (await readExternalConfig(host.process.docs)).profiles;
  const recovery = createExternalRecovery(() =>
    recoverExternalPresentation(service.manager, presentation),
  );
  let closing: Promise<void> | undefined;
  return {
    ...service,
    monitor,
    adapters,
    memberTaskRunner: memberTaskRunnerOf(service.manager),
    openSession,
    get ready() {
      return recovery.ready;
    },
    submit: createDirectSubmitter(service.manager, profiles),
    submitConversation: createConversationSubmitter(
      service.manager,
      profiles,
      createConversationChild,
    ),
    list: () => listCheckedProfiles(host, supervisor, env),
    check: (profileId: string) => checkProfile(host, supervisor, env, profileId),
    close(): Promise<void> {
      closing ??= cleanupExternalResources([
        () => recovery.close(),
        () => abortConversationSubmissions(host),
        () => service.manager.dispose(),
        () => supervisor.dispose(),
        () => disposeExternalPool(sessions),
        () => workJournals.clear(),
        () => taskJournals.clear(),
        () => service.clearCaches(),
      ]);
      return closing;
    },
  };
}

function publishedMessageEmitter(host: ToposHost) {
  return (task: ExternalTask, message: { id: string; text: string }) =>
    emitConversationFrame(
      host,
      task,
      externalMessageEvent(message.id, task.profile.name, message.text, true, true),
    );
}

async function checkProfile(
  host: ToposHost,
  supervisor: ReturnType<typeof createNodeProcessSupervisor>,
  env: Record<string, string>,
  profileId: string,
) {
  const profile = await externalProfile(host, profileId);
  const availability = await checkExternalProfile(profile, supervisor, env, host.process.home);
  const saved = await recordExternalCheck(host.process.docs, availability, profile);
  return saved.checks.find((check) => check.profileId === profile.id) ?? availability;
}

async function listCheckedProfiles(
  host: ToposHost,
  supervisor: ReturnType<typeof createNodeProcessSupervisor>,
  env: Record<string, string>,
) {
  const config = await readExternalConfig(host.process.docs);
  return Promise.all(
    config.profiles.map(async (profile) => ({
      ...profile,
      availability: await checkExternalProfile(profile, supervisor, env, host.process.home),
    })),
  );
}

async function externalProfile(host: ToposHost, profileId: string) {
  const profile = (await readExternalConfig(host.process.docs)).profiles.find(
    (item) => item.id === profileId,
  );
  if (profile === undefined) {
    throw new Error('找不到指定的 Agent 运行时档案。');
  }
  return profile;
}

async function createConversationChild(request: ConversationCommand): Promise<string> {
  // 内部日志由插件按需打开，不创建或广播另一条用户任务。
  return `${request.ownerSessionId}--external-${randomUUID()}`;
}

function emitExternalTask(
  host: ToposHost,
  journals: Map<string, ServerJournal>,
  task: ExternalTask,
  event?: ProviderEvent,
): void {
  emitTask(host, journals, task, event);
  emitConversationTask(host, task, event);
}

function auditType(outcome: string): 'approval.resolved' | 'execution.resolved' {
  return outcome === 'approved' || outcome === 'denied'
    ? 'approval.resolved'
    : 'execution.resolved';
}

function emitTask(
  host: ToposHost,
  journals: Map<string, ServerJournal>,
  task: ExternalTask,
  event?: ProviderEvent,
): void {
  if (host.sessions.get(task.sessionId)?.workspaceId !== task.workspaceId) {
    return;
  }
  const instructionId = task.current?.id ?? task.id;
  let journal = journals.get(instructionId);
  if (journal === undefined) {
    journal = createServerJournal({ runId: instructionId });
    journals.set(instructionId, journal);
  }
  const emit = (value: AgentEvent) => host.emitFrame(task.sessionId, journal!.event(value));
  if (event?.kind === 'text') {
    emit({ type: 'message.delta', channel: 'answer', text: event.text, messageId: instructionId });
  }
  if (event?.kind === 'terminal') {
    emit({ type: 'message.end', channel: 'answer', messageId: instructionId });
  }
  if (event !== undefined) {
    return;
  }
  setExternalQueue(
    host,
    task.sessionId,
    task.status === 'awaiting-authorization' ? [] : task.queue,
  );
  if (task.status === 'running') {
    host.emitStatus(task.sessionId, 'running');
  } else if (task.status === 'queued') {
    host.emitStatus(task.sessionId, 'queued');
  } else if (task.status !== 'awaiting-authorization') {
    host.emitStatus(task.sessionId, 'idle', task.error, task.status === 'cancelled');
  }
}

function sessionOpener(host: ToposHost, sessions: Map<string, Promise<SessionContext>>) {
  const openSession = (workspaceId: string, sessionId: string) => {
    let session = sessions.get(sessionCacheKey(workspaceId, sessionId));
    if (session === undefined) {
      session = host
        .workspaceOf(workspaceId)
        .then((workspace) => openSessionContext(workspace, { sessionId }));
      sessions.set(sessionCacheKey(workspaceId, sessionId), session);
      const opened = session;
      void opened.catch(() => {
        const key = sessionCacheKey(workspaceId, sessionId);
        if (sessions.get(key) === opened) {
          sessions.delete(key);
        }
      });
    }
    return session;
  };
  return openSession;
}

async function auditExternalTask(
  host: ToposHost,
  task: ExternalTask,
  action: string,
  outcome: 'approved' | 'denied' | 'succeeded' | 'failed',
) {
  await host.security.noteGovernance({
    type: action.endsWith('authorization.requested') ? 'approval.requested' : auditType(outcome),
    sessionId: task.ownerSessionId,
    workspaceId: task.workspaceId,
    toolName: 'external_agent_dispatch',
    resourceKind: 'external-agent',
    actionSummary: action,
    targetSummary: task.directory.cwd,
    rawInput: { taskId: task.id, agent: task.profile.name, permission: task.permission },
    ...(outcome === 'approved' || outcome === 'denied'
      ? { decision: outcome }
      : { execution: { status: outcome } }),
  });
}

async function recoverExternalPresentation(
  manager: ReturnType<typeof createExternalService>['manager'],
  presentation: ReturnType<typeof createExternalPresentation>,
) {
  await manager.recover();
  for (const task of await manager.repository.list()) {
    if (
      task.delivery === 'conversation' &&
      !['running', 'queued', 'awaiting-authorization'].includes(task.status)
    ) {
      try {
        const records = await readExternalHistory(manager.options.journal, task);
        const turns = await restoreTurnSummaries(task, records, manager.options.journal);
        const completed = turns
          .filter((turn) => turn.status === 'completed' && turn.finishedAt)
          .at(-1);
        if (completed?.finishedAt) {
          await recordExternalSuccess(manager.options.docs, task.profile, completed.finishedAt);
        }
        if (JSON.stringify(turns) !== JSON.stringify(task.turns ?? [])) {
          await manager.repository.patch(task.id, { turns });
        }
        const restored = { ...task, turns };
        await presentation.restoreVersions(restored);
        await presentation.restoreFiles(restored, records);
      } catch (error) {
        process.stderr.write(`外部任务 ${task.id} 的文件与过程恢复未完成：${String(error)}\n`);
      }
    }
  }
}

function externalEnvironment(host: ToposHost): Record<string, string> {
  return Object.fromEntries(
    Object.entries(host.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}
