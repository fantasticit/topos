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
import type { PluginProcessRunAttachmentProvider, ProcessSupervisor } from '@topos/plugin-node-api';

import { readExternalConfig } from '../config.js';
import { createDirectSubmitter } from '../direct.js';
import {
  cleanupExternalResources,
  createExternalRecovery,
  createExternalSessionPool,
} from '../runtime-lifecycle.js';
import { createExternalService } from '../service.js';
import { settleExternalLayout } from './migrate.js';
import { sessionCacheKey } from '../scope.js';
import type { ProviderEvent } from '../ports.js';
import type { AuthorizeTask, ExternalTask } from '../task-types.js';
import { createExternalAdapters, disposeExternalAdapters } from '../adapters.js';
import { externalAuditEvent } from '../audit-event.js';
import { createExternalProfileQueries } from '../profile-queries.js';
import { createNodeWorkspaceManager } from './workspace.js';
import { externalWorktreesRootOf } from './data-dirs.js';
import { openConfiguredMessageBridge } from './message-bridge-config.js';
import { isExternalProcessAlive } from './process-alive.js';
import { createExternalTaskProcessSupervisor } from './task-process-control.js';

export interface StandaloneExternalRuntimeOptions {
  readonly context: ProcessContext;
  readonly userId: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly processSupervisor?: ProcessSupervisor | undefined;
  readonly processRuns?: PluginProcessRunAttachmentProvider | undefined;
  readonly openWorkspace: (workspaceId: string) => Promise<WorkspaceContext>;
  readonly openSession: (workspace: WorkspaceContext, sessionId: string) => SessionContext;
}

/** 为无插件后台控制器的宿主组装外部 Agent；工作区开启策略仍由组合根注入。 */
export function createStandaloneExternalRuntime(options: StandaloneExternalRuntimeOptions) {
  const { context, userId } = options;
  const env = cleanEnvironment(options.env);
  const profiles = async () => (await readExternalConfig(context.docs)).profiles;
  const supervisor =
    options.processSupervisor ??
    (options.processRuns === undefined
      ? unavailableProcessSupervisor()
      : createExternalTaskProcessSupervisor({
          runs: options.processRuns,
          profiles,
          environment: options.env,
        }));
  const listeners = new Set<(task: ExternalTask, event?: ProviderEvent) => void>();
  const workListeners = new Map<string, AgentEventSink>();
  const authorizers = createHandoffAuthorizers();
  const pool = createExternalSessionPool({
    openWorkspace: options.openWorkspace,
    openSession: options.openSession,
    disposeWorkspaces: true,
  });
  const audit = createExternalAudit(context, userId);
  const adapters = createExternalAdapters(supervisor, env);
  const service = createExternalService({
    context,
    userId,
    lifecycleId: randomUUID(),
    pid: process.pid,
    ownerAlive: isExternalProcessAlive,
    workspace: createNodeWorkspaceManager({
      root: externalWorktreesRootOf(context.layout, userId),
      docs: context.docs,
      supervisor,
      env,
    }),
    adapters,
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
  const recovery = createExternalRecovery(async () => {
    // 旧分层数据先搬进新落点，任务恢复与之后的读写才看得见它们。
    await settleExternalLayout({ docs: context.docs, layout: context.layout, userId });
    await service.manager.recover();
  });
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
    ...createExternalProfileQueries({
      profiles,
      supervisor,
      environment: env,
      cwd: context.home,
    }),
    close(): Promise<void> {
      closing ??= cleanupExternalResources([
        () => recovery.close(),
        () => service.manager.dispose(),
        () => disposeExternalAdapters(adapters),
        () => supervisor.dispose(),
        () => pool.close(),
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

function unavailableProcessSupervisor(): ProcessSupervisor {
  return Object.freeze({
    async launch() {
      throw new Error('当前组合根没有为外部 Agent 签发进程能力。');
    },
    async dispose() {},
  });
}

function cleanEnvironment(env: StandaloneExternalRuntimeOptions['env']): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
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

function auditAppender(audit: ReturnType<typeof createExternalAudit>) {
  return async (
    task: ExternalTask,
    action: string,
    outcome: 'approved' | 'denied' | 'succeeded' | 'failed',
  ) => {
    await audit.append({
      id: randomUUID(),
      at: Date.now(),
      ...externalAuditEvent(task, action, outcome),
    });
  };
}
