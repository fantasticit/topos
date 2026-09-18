import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  createSecurityAuditStore,
  type ProcessContext,
  type SessionContext,
  type SecurityAuditEvent,
  type AgentEventSink,
} from '@topos/core';
import {
  createExternalService,
  createExternalRecovery,
  cleanupExternalResources,
  disposeExternalPool,
  sessionCacheKey,
  createDirectSubmitter,
  createCodexAdapter,
  createClaudeAdapter,
  createGeminiAdapter,
  createAntigravityAdapter,
  readExternalConfig,
  checkExternalProfile,
  type ProcessSupervisor,
  type ExternalTask,
  type ProviderEvent,
  type AgentProfile,
} from '@topos/plugin-external-agent';
import {
  createNodeProcessSupervisor,
  isExternalProcessAlive,
  createNodeWorkspaceManager,
  openConfiguredMessageBridge,
} from '@topos/plugin-external-agent/node';
import type { EnvTable } from './config.js';
import { openWorkspace, openSession } from './runtime-scopes.js';
import { createHandoffAuthorizers } from './handoff-authorizers.js';

export function createCliExternalRuntime(
  context: ProcessContext,
  userId: string,
  env: EnvTable,
  injected?: ProcessSupervisor,
) {
  const supervisor = injected ?? createNodeProcessSupervisor();
  const cleanEnv = Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const listeners = new Set<(task: ExternalTask, event?: ProviderEvent) => void>();
  const workListeners = new Map<string, AgentEventSink>();
  const handoffAuthorizers = createHandoffAuthorizers();
  const { open, sessions, workspaces } = sessionPool(context, userId);
  const audit = externalAudit(context, userId);
  const service = createExternalService({
    context,
    userId,
    lifecycleId: randomUUID(),
    pid: process.pid,
    ownerAlive: isExternalProcessAlive,
    workspace: createNodeWorkspaceManager({
      root: path.join(context.home, 'external-agent', 'worktrees'),
      docs: context.docs,
      supervisor,
      env: cleanEnv,
    }),
    adapters: {
      codex: createCodexAdapter(supervisor, cleanEnv),
      claude: createClaudeAdapter(supervisor, cleanEnv),
      gemini: createGeminiAdapter(supervisor, cleanEnv),
      antigravity: createAntigravityAdapter(supervisor, cleanEnv),
    },
    openSession: open,
    bridgeFactory: (handler) => openConfiguredMessageBridge(handler, cleanEnv),
    authorizeHandoff: handoffAuthorizers.authorize,
    emitWork: (task) => (event) =>
      workListeners.get(sessionCacheKey(task.workspaceId, task.ownerSessionId))?.(event),
    notify: (task, event) => {
      for (const listener of listeners) {
        listener(task, event);
      }
    },
    audit: auditAppender(audit),
  });
  const profiles = async () => (await readExternalConfig(context.docs)).profiles;
  const recovery = createExternalRecovery(() => service.manager.recover());
  let closing: Promise<void> | undefined;
  return {
    ...service,
    useHandoffAuthorizer: handoffAuthorizers.register,
    get ready() {
      return recovery.ready;
    },
    openSession: open,
    profiles,
    submit: createDirectSubmitter(service.manager, profiles),
    listen(listener: (task: ExternalTask, event?: ProviderEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emitWork(sessionId: string, workspaceId: string, emit: AgentEventSink) {
      const key = sessionCacheKey(workspaceId, sessionId);
      workListeners.set(key, emit);
      return () => {
        if (workListeners.get(key) === emit) {
          workListeners.delete(key);
          service.releaseWorkStore(workspaceId, sessionId);
        }
      };
    },
    ...profileQueries(profiles, supervisor, cleanEnv, context.home),
    close(): Promise<void> {
      closing ??= cleanupExternalResources([
        () => recovery.close(),
        () => service.manager.dispose(),
        () => supervisor.dispose(),
        () => disposeExternalPool(sessions),
        () => disposeExternalPool(workspaces),
        () => {
          listeners.clear();
          workListeners.clear();
          service.clearCaches();
        },
      ]);
      return closing;
    },
  };
}

function profileQueries(
  profiles: () => Promise<readonly AgentProfile[]>,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  home: string,
) {
  return {
    async check(id: string) {
      const profile = (await profiles()).find((item) => item.id === id);
      if (profile === undefined) {
        throw new Error('找不到指定的外部 Agent 档案。');
      }
      return checkExternalProfile(profile, supervisor, env, home);
    },
    async list() {
      return Promise.all(
        (await profiles()).map(async (profile) => ({
          ...profile,
          availability: await checkExternalProfile(profile, supervisor, env, home),
        })),
      );
    },
  };
}

const runtimes = new WeakMap<
  ProcessContext,
  Map<string, ReturnType<typeof createCliExternalRuntime>>
>();
export function cliExternalRuntime(context: ProcessContext, userId: string, env: EnvTable) {
  let users = runtimes.get(context);
  if (users === undefined) {
    users = new Map();
    runtimes.set(context, users);
  }
  let runtime = users.get(userId);
  if (runtime === undefined) {
    runtime = createCliExternalRuntime(context, userId, env);
    users.set(userId, runtime);
  }
  return runtime;
}
export async function closeCliExternalRuntime(context: ProcessContext): Promise<void> {
  try {
    await cleanupExternalResources(
      [...(runtimes.get(context)?.values() ?? [])].map((runtime) => () => runtime.close()),
    );
  } finally {
    runtimes.delete(context);
  }
}

function sessionPool(context: ProcessContext, userId: string) {
  const sessions = new Map<string, Promise<SessionContext>>();
  const workspaces = new Map<string, ReturnType<typeof openWorkspace>>();
  const open = (workspaceId: string, sessionId: string): Promise<SessionContext> => {
    let session = sessions.get(sessionCacheKey(workspaceId, sessionId));
    if (session === undefined) {
      let workspace = workspaces.get(workspaceId);
      if (workspace === undefined) {
        workspace = openWorkspace(context, { userId, workspaceId, createIfMissing: true });
        workspaces.set(workspaceId, workspace);
        const opened = workspace;
        void opened.catch(() => {
          if (workspaces.get(workspaceId) === opened) {
            workspaces.delete(workspaceId);
          }
        });
      }
      session = workspace.then((value) => openSession(value, sessionId));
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
  return { open, sessions, workspaces };
}

function externalAudit(context: ProcessContext, userId: string) {
  const auditRoot = path.join(context.layout.user(userId).security, 'audit');
  const openEvents = () =>
    context.storage.createEventStore<SecurityAuditEvent>(path.join(auditRoot, 'events'));
  const audit = createSecurityAuditStore({
    events: openEvents(),
    openEvents,
    docs: context.storage.createDocStore(path.join(auditRoot, 'index')),
  });
  return audit;
}

function auditType(action: string, outcome: string): SecurityAuditEvent['type'] {
  if (action.endsWith('authorization.requested')) {
    return 'approval.requested';
  }
  return outcome === 'approved' || outcome === 'denied'
    ? 'approval.resolved'
    : 'execution.resolved';
}

function auditAppender(audit: ReturnType<typeof externalAudit>) {
  return async (
    task: ExternalTask,
    action: string,
    outcome: 'approved' | 'denied' | 'succeeded' | 'failed',
  ) => {
    await audit.append({
      id: randomUUID(),
      at: Date.now(),
      type: auditType(action, outcome),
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
  };
}
