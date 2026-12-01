import {
  openSessionContext,
  openWorkspaceContext,
  settleCleanup,
  type AgentEventSink,
  type DocStore,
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
  PLUGIN_USER_RUNTIME_CAPABILITY,
  type PluginProcessRunAttachmentFactory,
  type PluginUserRuntime,
  type PluginUserRuntimeAccess,
} from '@topos/plugin-node-api';

import {
  createExternalHostFacade,
  createExternalOwnedRuntime,
  type ExternalHostFacade,
} from './node/host-runtime.js';
import { settleExternalLayout } from './node/migrate.js';
import { externalUserRuntimeOptions } from './node/user-runtime-options.js';
import { bindEngineSession, type ExternalBindPorts } from './node/session-bind.js';
import type { ExternalSessionFactory } from './runtime.js';
import { withSessionPresentation } from './node/session-presentation.js';
import {
  createExternalSessionInputs,
  withSessionInputs,
  type ExternalSessionInputs,
} from './node/session-input/index.js';
import { createExternalFileLibrary } from './file-library.js';
import {
  createStandaloneExternalRuntime,
  type StandaloneExternalRuntimeOptions,
} from './node/standalone-runtime.js';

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
  /** 组合根交了用户资源时才有：委派任务新建会话、固定引擎会话绑定都经它。 */
  binding?: { readonly ports: ExternalBindPorts; readonly access: PluginUserRuntime };
  /** 平台签发了会话控制端口时才有：本插件经它认领会话输入（U19）。 */
  sessionInputs?: ExternalSessionInputs | undefined;
  /** 会话绑定所在的文档存储（与认领时读绑定的是同一份）。 */
  docs?: DocStore | undefined;
}

/** 召唤接管用的那几样：绑定所在的存储、用户与运行时门面。 */
export interface ExternalSummonPorts {
  readonly userId: string;
  readonly docs: DocStore;
  readonly runtime: ExternalHostFacade;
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
  /** 当前唯一打开的用户作用域的会话输入；认领上下文不带用户，宿主同一时刻只开一个。 */
  currentSessionInputs(): ExternalSessionInputs | undefined;
  /** 当前唯一打开的用户作用域的运行时门面（成员运行时槽用；同一时刻只开一个）。 */
  currentControlRuntime(): ExternalHostFacade | undefined;
  /** 固定引擎会话的绑定端口（控制方法用）；组合根没交用户资源时缺省。 */
  bindPortsFor(scope: PluginDataScopeHandle): ExternalBindPorts | undefined;
  /** 委派任务的会话工厂；组合根没交用户资源时缺省（只取标识）。 */
  sessionFactoryFor(run: RunContext): ExternalSessionFactory | undefined;
  /** 当前唯一打开的用户作用域的召唤接管端口（成员运行时槽的 `adoptSession` 用）。 */
  currentSummonPorts(): ExternalSummonPorts | undefined;
  sessionInputsFor(userId: string): ExternalSessionInputs | undefined;
}

function matchesRun(run: RunContext, record: RunRecord): boolean {
  const workspace = run.session.workspace;
  return (
    run.session.sessionId === record.session.id &&
    workspace.workspaceId === record.session.workspace.id &&
    workspace.userId === record.session.workspace.user.id
  );
}

/** 委派任务的会话：组合根新建一条普通会话，本插件把它固定交给所选运行时。 */
function sessionFactoryFor(
  records: LifecycleRecords,
  run: RunContext,
): ExternalSessionFactory | undefined {
  const record = records.runs.get(run);
  const user =
    record !== undefined && matchesRun(run, record) ? record.session.workspace.user : undefined;
  const binding = user?.binding;
  if (user === undefined || binding === undefined) {
    return undefined;
  }
  return async (workspaceId, selection) => {
    if (user.closed) {
      throw new Error('外部 Agent 用户作用域已经关闭。');
    }
    // 绑定在会话进列表之前做完；绑定失败整条撤回，列表与日志都不留这条会话。
    return binding.access.createSession(workspaceId, {
      prepare: (sessionId) =>
        bindEngineSession(binding.ports, { workspaceId, sessionId, ...selection }),
    });
  };
}

function closeOnce(task: () => void | Promise<void>): () => Promise<void> {
  let closing: Promise<void> | undefined;
  return () => (closing ??= Promise.resolve().then(task));
}

interface LifecycleRecords {
  readonly users: WeakMap<PluginDataScopeHandle, UserRecord>;
  /** 仍打开着的用户作用域（会话输入按用户查找）。 */
  readonly open: Set<UserRecord>;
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

/**
 * 组合根交来通用的用户资源时，在用户作用域里起本插件的长生命周期运行时：入库经插件间调用
 * （资料库插件缺席时明确降级），会话呈现与会话输入经平台按本插件这一代签发的端口自建。
 */
function openHostRuntime(
  user: UserRecord,
  access: PluginUserRuntime,
  context: PluginScopeContext<'user'>,
  createOwnedRuntime: typeof createExternalOwnedRuntime,
  createHostFacade: typeof createExternalHostFacade,
): void {
  const files = createExternalFileLibrary(context.peers);
  const host = externalUserRuntimeOptions(access, context.presentation);
  // 会话输入与运行时互相引用：门面建好之前不会有任务通知或认领到达。
  const late: { facade?: ExternalHostFacade } = {};
  const sessionInputs =
    context.sessionControl === undefined
      ? undefined
      : createExternalSessionInputs({
          onSessionSourceChanged: access.invalidateCatalog,
          userId: user.id,
          docs: host.context.docs,
          control: context.sessionControl,
          presenter: context.presentation,
          files,
          runtime: () => {
            if (late.facade === undefined) {
              throw new Error('外部 Agent 运行时尚未就绪。');
            }
            return late.facade;
          },
        });
  const runtime = createOwnedRuntime(
    withSessionPresentation(withSessionInputs(host, sessionInputs), context.presentation, files),
  );
  const controlRuntime = createHostFacade(runtime, files);
  late.facade = controlRuntime;
  user.runtime = runtime;
  user.controlRuntime = controlRuntime;
  user.sessionInputs = sessionInputs;
  // 召唤接管要靠会话输入认领才生效：组合根没签发会话控制时不交接管端口（接管当场拒）。
  user.docs = sessionInputs === undefined ? undefined : host.context.docs;
  user.binding = {
    access,
    ports: {
      userId: user.id,
      docs: host.context.docs,
      runtime: controlRuntime,
      createSession: access.createSession,
    },
  };
  // 运行时恢复完之后先为本插件占着的会话各报一份队列快照：宿主重启后的「正在恢复」占位据此原位替换。
  void runtime.ready
    .then(() => (user.closed ? undefined : sessionInputs?.publishHeldQueues()))
    .catch(() => undefined);
}

function lifecycleContribution(
  records: LifecycleRecords,
  createOwnedRuntime: typeof createExternalOwnedRuntime,
  createHostFacade: typeof createExternalHostFacade,
): PluginLifecycleContribution {
  const { users, workspaces, sessions, runs } = records;
  return Object.freeze({
    async openUser(context: PluginScopeContext<'user'>) {
      const user: UserRecord = { id: context.scope.assertActive().id, closed: false };
      const access = context.platform.capability<PluginUserRuntimeAccess>(
        PLUGIN_USER_RUNTIME_CAPABILITY,
      );
      if (access !== undefined) {
        const opened = access.open();
        // 旧分层数据先搬进新落点，之后才有工作区、控制面与运行时读写它。
        await settleExternalLayout({
          docs: opened.runtime.docs,
          layout: opened.runtime.layout,
          userId: opened.userId,
        });
        openHostRuntime(user, opened, context, createOwnedRuntime, createHostFacade);
      }
      users.set(context.scope, user);
      records.open.add(user);
      const close = closeOnce(async () => {
        user.closed = true;
        records.open.delete(user);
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
    open: new Set(),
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
    currentSessionInputs: () => [...records.open].find((user) => !user.closed)?.sessionInputs,
    currentControlRuntime: () => [...records.open].find((user) => !user.closed)?.controlRuntime,
    currentSummonPorts() {
      const user = [...records.open].find((one) => !one.closed);
      return user?.docs === undefined || user.controlRuntime === undefined
        ? undefined
        : { userId: user.id, docs: user.docs, runtime: user.controlRuntime };
    },
    bindPortsFor(scope: PluginDataScopeHandle) {
      const user = records.users.get(scope);
      return user === undefined || user.closed ? undefined : user.binding?.ports;
    },
    sessionFactoryFor: (run: RunContext) => sessionFactoryFor(records, run),
    sessionInputsFor: (userId: string) =>
      [...records.open].find((user) => !user.closed && user.id === userId)?.sessionInputs,
  });
}
