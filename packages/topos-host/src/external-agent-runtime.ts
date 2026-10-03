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
  createExternalMemberTaskRunner,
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
    memberTaskRunner: createExternalMemberTaskRunner(service.manager),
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
