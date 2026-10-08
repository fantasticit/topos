import {
  openSessionContext,
  openWorkspaceContext,
  settleCleanup,
  type AgentEventSink,
  type RunContext,
} from '@topos/core';
import type {
  PluginDataScopeHandle,
  PluginLifecycleContribution,
  PluginProcessRunAttachmentProvider,
  PluginScopeContext,
} from '@topos/plugin-node-api';
import {
  PLUGIN_PROCESS_RUN_ATTACHMENTS_CAPABILITY,
  type PluginProcessRunAttachmentFactory,
} from '@topos/plugin-node-api';

import {
  createExternalHostFacade,
  createExternalOwnedRuntime,
  type ExternalHostFacade,
  type ExternalRuntimeHostOptions,
} from './node/host-runtime.js';
import { withSessionPresentation } from './node/session-presentation.js';
import { createExternalFileLibrary, type ExternalFileLibrary } from './file-library.js';
import {
  createStandaloneExternalRuntime,
  type StandaloneExternalRuntimeOptions,
} from './node/standalone-runtime.js';

export const EXTERNAL_RUNTIME_PLATFORM_CAPABILITY = 'external-agent.runtime';

/** 插件交给组合根的端口：组合根实现会话与文件 I/O 时，入库一律经它走插件间调用。 */
export interface ExternalRuntimeOpenAccess {
  readonly files: ExternalFileLibrary;
}

export interface ExternalRuntimePlatformPort {
  /** 返回组合根拥有的原始窄端口；调用本身受 user scope epoch guard。 */
  open(access: ExternalRuntimeOpenAccess): ExternalRuntimeHostOptions;
  /** 只发布 Host 真正消费的用例端口；领域对象与关闭权不越过插件边界。 */
  publish(runtime: ExternalHostFacade): () => void;
}

interface RunContextPort {
  current(): RunContext;
}

class UserScopeClosedDuringOpeningError extends Error {}

export type ExternalOwnedRuntime = ReturnType<typeof createExternalOwnedRuntime>;
type StandaloneExternalRuntime = ReturnType<typeof createStandaloneExternalRuntime>;

/** AgentExtension 与 Work provider 真正消费的 owner runtime 最小形状。 */
export interface ExternalRunRuntime {
  readonly ready: Promise<void>;
  readonly manager: ExternalOwnedRuntime['manager'];
  readonly profiles: ExternalOwnedRuntime['profiles'];
  readonly list: ExternalOwnedRuntime['list'];
  useWorkStore: ExternalOwnedRuntime['useWorkStore'];
  emitWork?(sessionId: string, workspaceId: string, emit: AgentEventSink): () => void;
  quiesce?(): void | Promise<void>;
  closeSession?(workspaceId: string, sessionId: string): void | Promise<void>;
  closeWorkspace?(workspaceId: string): void | Promise<void>;
  close(): Promise<void>;
}

export type { ExternalHostFacade } from './node/host-runtime.js';

interface UserRecord {
  readonly id: string;
  closed: boolean;
  runtime?: ExternalRunRuntime | undefined;
  controlRuntime?: ExternalHostFacade | undefined;
  opening?: Promise<ExternalRunRuntime> | undefined;
  unpublish?: (() => void) | undefined;
}

interface WorkspaceRecord {
  readonly id: string;
  readonly user: UserRecord;
}

interface SessionRecord {
  readonly id: string;
  readonly workspace: WorkspaceRecord;
}

interface RunRecord {
  readonly session: SessionRecord;
  readonly processRuns?: PluginProcessRunAttachmentProvider | undefined;
}

interface ExternalPluginLifecycleDependencies {
  readonly createOwnedRuntime?: typeof createExternalOwnedRuntime;
  readonly createHostFacade?: typeof createExternalHostFacade;
  readonly createStandaloneRuntime?: (
    options: StandaloneExternalRuntimeOptions,
  ) => StandaloneExternalRuntime;
}

export interface ExternalPluginLifecycle {
  readonly contribution: PluginLifecycleContribution;
  controlRuntimeFor(scope: PluginDataScopeHandle): ExternalHostFacade | undefined;
  ensureRuntime(
    run: RunContext,
    environment: Readonly<Record<string, string | undefined>>,
  ): Promise<ExternalRunRuntime>;
  runtimeFor(run: RunContext): ExternalRunRuntime | undefined;
}

function matchesRun(run: RunContext, record: RunRecord): boolean {
  const workspace = run.session.workspace;
  return (
    run.session.sessionId === record.session.id &&
    workspace.workspaceId === record.session.workspace.id &&
    workspace.userId === record.session.workspace.user.id
  );
}

function closeOnce(task: () => void | Promise<void>): () => Promise<void> {
  let closing: Promise<void> | undefined;
  return () => (closing ??= Promise.resolve().then(task));
}

interface LifecycleRecords {
  readonly users: WeakMap<PluginDataScopeHandle, UserRecord>;
  readonly workspaces: WeakMap<PluginDataScopeHandle, WorkspaceRecord>;
  readonly sessions: WeakMap<PluginDataScopeHandle, SessionRecord>;
  readonly runs: WeakMap<RunContext, RunRecord>;
}

function runtimeFor(records: LifecycleRecords, run: RunContext): ExternalRunRuntime | undefined {
  const record = records.runs.get(run);
  return record !== undefined && matchesRun(run, record)
    ? record.session.workspace.user.runtime
    : undefined;
}

async function ensureRuntime(
  records: LifecycleRecords,
  createStandaloneRuntime: NonNullable<
    ExternalPluginLifecycleDependencies['createStandaloneRuntime']
  >,
  run: RunContext,
  environment: Readonly<Record<string, string | undefined>>,
): Promise<ExternalRunRuntime> {
  const record = records.runs.get(run);
  if (record === undefined || !matchesRun(run, record)) {
    throw new Error('外部 Agent 运行上下文与插件生命周期不匹配。');
  }
  const user = record.session.workspace.user;
  if (user.closed) {
    throw new Error('外部 Agent 用户作用域已经关闭。');
  }
  if (user.runtime !== undefined) {
    const runtime = user.runtime;
    await runtime.ready;
    if (user.closed) {
      throw new Error('外部 Agent 用户作用域已经关闭。');
    }
    return runtime;
  }
  if (user.opening === undefined) {
    const workspace = run.session.workspace;
    const opening = Promise.resolve().then(async () => {
      const runtime = createStandaloneRuntime({
        context: workspace.process,
        userId: user.id,
        env: environment,
        openWorkspace: (workspaceId) =>
          openWorkspaceContext(workspace.process, {
            userId: user.id,
            workspaceId,
            createIfMissing: true,
          }),
        openSession: (opened, sessionId) => openSessionContext(opened, { sessionId }),
        ...(record.processRuns === undefined ? {} : { processRuns: record.processRuns }),
      });
      try {
        await runtime.ready;
        if (user.closed) {
          throw new UserScopeClosedDuringOpeningError('外部 Agent 用户作用域已经关闭。');
        }
        user.runtime = runtime;
        return runtime;
      } catch (primary) {
        await settleCleanup([() => runtime.close()], {
          message: '外部 Agent 运行时启动回滚失败。',
          primary,
        });
        throw primary;
      }
    });
    user.opening = opening;
    const clearOpening = (): void => {
      if (user.opening === opening) {
        user.opening = undefined;
      }
    };
    void opening.then(clearOpening, clearOpening);
  }
  return await user.opening;
}

function lifecycleContribution(
  records: LifecycleRecords,
  createOwnedRuntime: typeof createExternalOwnedRuntime,
  createHostFacade: typeof createExternalHostFacade,
): PluginLifecycleContribution {
  const { users, workspaces, sessions, runs } = records;
  return Object.freeze({
    openUser(context: PluginScopeContext<'user'>) {
      const user: UserRecord = { id: context.scope.assertActive().id, closed: false };
      const port = context.platform.capability<ExternalRuntimePlatformPort>(
        EXTERNAL_RUNTIME_PLATFORM_CAPABILITY,
      );
      if (port !== undefined) {
        // 入库经插件间调用，端口按本插件这一代签发；资料库插件缺席时明确降级。
        const files = createExternalFileLibrary(context.peers);
        // 会话呈现经平台按本插件这一代签发的端口自建；宿主只交 I/O 端口。
        const runtime = createOwnedRuntime(
          withSessionPresentation(port.open({ files }), context.presentation, files),
        );
        const controlRuntime = createHostFacade(runtime, files);
        user.runtime = runtime;
        user.controlRuntime = controlRuntime;
        user.unpublish = port.publish(controlRuntime);
      }
      users.set(context.scope, user);
      const close = closeOnce(async () => {
        user.closed = true;
        user.unpublish?.();
        users.delete(context.scope);
        try {
          await user.opening;
        } catch (error) {
          if (!(error instanceof UserScopeClosedDuringOpeningError)) {
            throw error;
          }
        }
        await user.runtime?.close();
      });
      return {
        quiesce: () => user.runtime?.quiesce?.(),
        close,
      };
    },
    openWorkspace(context: PluginScopeContext<'workspace'>) {
      const user = context.parent === undefined ? undefined : users.get(context.parent);
      if (user === undefined) {
        return { close() {} };
      }
      const record = { id: context.scope.assertActive().id, user };
      workspaces.set(context.scope, record);
      return {
        async close() {
          workspaces.delete(context.scope);
          await user.runtime?.closeWorkspace?.(record.id);
        },
      };
    },
    openSession(context: PluginScopeContext<'session'>) {
      const workspace = context.parent === undefined ? undefined : workspaces.get(context.parent);
      if (workspace === undefined) {
        return { close() {} };
      }
      const record = { id: context.scope.assertActive().id, workspace };
      sessions.set(context.scope, record);
      return {
        async close() {
          sessions.delete(context.scope);
          await workspace.user.runtime?.closeSession?.(workspace.id, record.id);
        },
      };
    },
    openRun(context: PluginScopeContext<'run'>) {
      const session = context.parent === undefined ? undefined : sessions.get(context.parent);
      const run = context.platform.capability<RunContextPort>('run.context')?.current();
      if (session === undefined || run === undefined || !matchesRun(run, { session })) {
        return { close() {} };
      }
      const processFactory = context.platform.capability<PluginProcessRunAttachmentFactory>(
        PLUGIN_PROCESS_RUN_ATTACHMENTS_CAPABILITY,
      );
      const processRuns = processFactory?.forPlugin(context.scope.assertActive().plugin);
      runs.set(run, { session, ...(processRuns === undefined ? {} : { processRuns }) });
      return {
        close() {
          runs.delete(run);
        },
      };
    },
  });
}

/** generation 内的 user runtime 与 run lease；CLI 与 Host 共享同一份 owner 状态。 */
export function createExternalPluginLifecycle(
  dependencies: ExternalPluginLifecycleDependencies = {},
): ExternalPluginLifecycle {
  const createOwnedRuntime = dependencies.createOwnedRuntime ?? createExternalOwnedRuntime;
  const createHostFacade = dependencies.createHostFacade ?? createExternalHostFacade;
  const createStandaloneRuntime =
    dependencies.createStandaloneRuntime ?? createStandaloneExternalRuntime;
  const records: LifecycleRecords = {
    users: new WeakMap(),
    workspaces: new WeakMap(),
    sessions: new WeakMap(),
    runs: new WeakMap(),
  };

  return Object.freeze({
    contribution: lifecycleContribution(records, createOwnedRuntime, createHostFacade),
    controlRuntimeFor(scope: PluginDataScopeHandle) {
      const user = records.users.get(scope);
      return user === undefined || user.closed ? undefined : user.controlRuntime;
    },
    ensureRuntime: (run: RunContext, environment: Readonly<Record<string, string | undefined>>) =>
      ensureRuntime(records, createStandaloneRuntime, run, environment),
    runtimeFor: (run: RunContext) => runtimeFor(records, run),
  });
}
