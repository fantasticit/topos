import { randomUUID } from 'node:crypto';
import path from 'node:path';

import {
  createSecurityAuditStore,
  type AgentEventSink,
  type ProcessContext,
  type SecurityAuditEvent,
  type SessionContext,
  type WorkspaceContext,
} from '@topos/core';
import type { ProcessSupervisor } from '@topos/plugin-node-api';
import { createNodeProcessSupervisor } from '@topos/plugin-node-api/node';

import { checkExternalProfile } from '../check.js';
import { readExternalConfig } from '../config.js';
import { createDirectSubmitter } from '../direct.js';
import {
  cleanupExternalResources,
  createExternalRecovery,
  disposeExternalPool,
} from '../runtime-lifecycle.js';
import { createExternalService } from '../service.js';
import { sessionCacheKey } from '../scope.js';
import type { AgentProfile, ProviderEvent } from '../ports.js';
import type { AuthorizeTask, ExternalTask } from '../task-types.js';
import { createExternalAdapters } from '../adapters.js';
import { createNodeWorkspaceManager } from './workspace.js';
import { openConfiguredMessageBridge } from './message-bridge-config.js';
import { isExternalProcessAlive } from './process-alive.js';
import { resolveProgram } from './program.js';

export interface StandaloneExternalRuntimeOptions {
  readonly context: ProcessContext;
  readonly userId: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly processSupervisor?: ProcessSupervisor | undefined;
  readonly openWorkspace: (workspaceId: string) => Promise<WorkspaceContext>;
  readonly openSession: (workspace: WorkspaceContext, sessionId: string) => SessionContext;
}

/** 为无插件后台控制器的宿主组装外部 Agent；工作区开启策略仍由组合根注入。 */
export function createStandaloneExternalRuntime(options: StandaloneExternalRuntimeOptions) {
  const { context, userId } = options;
  const supervisor = options.processSupervisor ?? createNodeProcessSupervisor({ resolveProgram });
  const env = cleanEnvironment(options.env);
  const listeners = new Set<(task: ExternalTask, event?: ProviderEvent) => void>();
  const workListeners = new Map<string, AgentEventSink>();
  const authorizers = createHandoffAuthorizers();
  const pool = createSessionPool(options);
  const audit = createExternalAudit(context, userId);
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
      env,
    }),
    adapters: createExternalAdapters(supervisor, env),
    openSession: pool.open,
    bridgeFactory: (handler) => openConfiguredMessageBridge(handler, env),
    authorizeHandoff: authorizers.authorize,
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
    useHandoffAuthorizer: authorizers.register,
    get ready() {
      return recovery.ready;
    },
    openSession: pool.open,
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
    ...profileQueries(profiles, supervisor, env, context.home),
    close(): Promise<void> {
      closing ??= cleanupExternalResources([
        () => recovery.close(),
        () => service.manager.dispose(),
        () => supervisor.dispose(),
        () => disposeExternalPool(pool.sessions),
        () => disposeExternalPool(pool.workspaces),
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

function cleanEnvironment(env: StandaloneExternalRuntimeOptions['env']): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

function createSessionPool(options: StandaloneExternalRuntimeOptions) {
  const sessions = new Map<string, Promise<SessionContext>>();
  const workspaces = new Map<string, Promise<WorkspaceContext>>();
  const open = (workspaceId: string, sessionId: string): Promise<SessionContext> => {
    const key = sessionCacheKey(workspaceId, sessionId);
    let session = sessions.get(key);
    if (session === undefined) {
      const workspace = workspaceFor(options, workspaces, workspaceId);
      session = workspace.then((value) => options.openSession(value, sessionId));
      sessions.set(key, session);
      removeRejected(sessions, key, session);
    }
    return session;
  };
  return { open, sessions, workspaces };
}

function workspaceFor(
  options: StandaloneExternalRuntimeOptions,
  workspaces: Map<string, Promise<WorkspaceContext>>,
  workspaceId: string,
): Promise<WorkspaceContext> {
  let workspace = workspaces.get(workspaceId);
  if (workspace === undefined) {
    workspace = options.openWorkspace(workspaceId);
    workspaces.set(workspaceId, workspace);
    removeRejected(workspaces, workspaceId, workspace);
  }
  return workspace;
}

function removeRejected<T>(pool: Map<string, Promise<T>>, key: string, opened: Promise<T>): void {
  void opened.catch(() => {
    if (pool.get(key) === opened) {
      pool.delete(key);
    }
  });
}

export function createHandoffAuthorizers() {
  const authorizers = new Map<string, AuthorizeTask>();
  const authorize: AuthorizeTask = (request) =>
    authorizers.get(sessionCacheKey(request.task.workspaceId, request.task.ownerSessionId))?.(
      request,
    ) ?? Promise.resolve(false);
  return {
    authorize,
    register(sessionId: string, workspaceId: string, handler: AuthorizeTask) {
      const key = sessionCacheKey(workspaceId, sessionId);
      authorizers.set(key, handler);
      return () => {
        if (authorizers.get(key) === handler) {
          authorizers.delete(key);
        }
      };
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
        throw new Error('找不到指定的 Agent 运行时档案。');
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

function createExternalAudit(context: ProcessContext, userId: string) {
  const root = path.join(context.layout.user(userId).security, 'audit');
  const openEvents = () =>
    context.storage.createEventStore<SecurityAuditEvent>(path.join(root, 'events'));
  return createSecurityAuditStore({
    events: openEvents(),
    openEvents,
    docs: context.storage.createDocStore(path.join(root, 'index')),
  });
}

function auditType(action: string, outcome: string): SecurityAuditEvent['type'] {
  if (action.endsWith('authorization.requested')) {
    return 'approval.requested';
  }
  return outcome === 'approved' || outcome === 'denied'
    ? 'approval.resolved'
    : 'execution.resolved';
}

function auditAppender(audit: ReturnType<typeof createExternalAudit>) {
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
