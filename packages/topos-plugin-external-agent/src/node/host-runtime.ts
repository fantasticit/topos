import type { ProcessContext, WorkspaceContext } from '@topos/core';
import type { DuplexProcess, ProcessLaunch, ProcessSupervisor } from '@topos/plugin-node-api';

import { createExternalAdapters, disposeExternalAdapters } from '../adapters.js';
import { createExternalFileLibrary, type ExternalFileLibrary } from '../file-library.js';
import { readExternalConfig } from '../config.js';
import { createConversationSubmitter } from '../conversation.js';
import { createDirectSubmitter } from '../direct.js';
import { resumeExternalDelivery } from '../delivery-resolution.js';
import type { MemberActivityRouter } from '../member-activity.js';
import { createExternalMemberTaskRunner } from '../member-task-runner.js';
import { createExternalMonitor } from '../monitor.js';
import { createExternalProfileQueries } from '../profile-queries.js';
import {
  recoverExternalPresentation,
  type ExternalPresentationRecoveryPort,
} from '../presentation-recovery.js';
import {
  cleanupExternalResources,
  cleanupExternalResourcesConcurrently,
  createExternalRecovery,
  createExternalSessionPool,
} from '../runtime-lifecycle.js';
import { createExternalService, type ExternalServiceOptions } from '../service.js';
import type { ConversationCommand } from '../conversation.js';
import { changeExternalQueue, type ExternalQueueAction } from '../task-queue.js';
import { createExternalEngineQuotas } from '../quota/engine-quotas.js';
import { codexModelRows, type EngineModelRow } from '../engine/engine-models.js';
import type { ExternalEngine } from '../engine/engines.js';
import { CodexHosts } from '../providers/codex-thread.js';
import { externalWorktreesRootOf } from './data-dirs.js';
import { openConfiguredMessageBridge } from './message-bridge-config.js';
import { createNodeProcessSupervisor } from './supervisor.js';
import { createNodeWorkspaceManager } from './workspace.js';

type ServicePorts = Pick<
  ExternalServiceOptions,
  | 'userId'
  | 'lifecycleId'
  | 'pid'
  | 'ownerAlive'
  | 'authorizeHandoff'
  | 'publishedMessage'
  | 'openSession'
  | 'observeExecution'
  | 'resultReady'
  | 'emitWork'
  | 'notify'
  | 'audit'
  | 'permissionFor'
>;

export interface ExternalOwnedRuntimeOptions extends ServicePorts {
  readonly context: ProcessContext;
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * 仅供尚未迁完的 External user task runtime 使用的旧进程作用域。
   * 后台 profile-check 不得取得本端口；它只走声明式 PluginProcessAccess。
   */
  readonly processes?:
    | {
        readonly access: {
          launch(options: ProcessLaunch): Promise<DuplexProcess>;
        };
        close(): void | Promise<void>;
      }
    | undefined;
  readonly openWorkspace: (workspaceId: string) => Promise<WorkspaceContext>;
  readonly abortConversations: () => void | Promise<void>;
  readonly recoveryFailed: (taskId: string, error: unknown) => void;
  /** 会话呈现由本插件经平台呈现端口自建（`session-presentation.ts`）；缺席即不恢复过程帧。 */
  readonly presentationRecovery?: ExternalPresentationRecoveryPort | undefined;
  readonly createConversationChild: (request: ConversationCommand) => Promise<string>;
  /** 成员任务的过程流出口（`member-activity.ts`）；呈现端口缺席（命令行）时没有。 */
  readonly memberActivity?: MemberActivityRouter | undefined;
}

/** 呈现之外的全部端口：本插件拼上会话输入（`session-input/`）之后交给呈现那一层。 */
export type ExternalRuntimeBaseOptions = Omit<
  ExternalOwnedRuntimeOptions,
  | 'publishedMessage'
  | 'observeExecution'
  | 'resultReady'
  | 'presentationRecovery'
  | 'memberActivity'
>;

/**
 * 组合根交来的那一半：会话与工作区打开、审计、工作项帧等宿主 I/O。呈现（过程帧、结论
 * 回显、恢复）经平台呈现端口自建；任务状态汇报、交接授权与对话收场经平台会话控制端口
 * 自建（`session-input/`），都不再由宿主实现。
 */
export type ExternalRuntimeHostOptions = Omit<
  ExternalRuntimeBaseOptions,
  'notify' | 'authorizeHandoff' | 'abortConversations' | 'createConversationChild' | 'permissionFor'
>;

function externalProfileQueries(
  options: ExternalOwnedRuntimeOptions,
  supervisor: ProcessSupervisor,
  environment: Readonly<Record<string, string>>,
) {
  return createExternalProfileQueries({
    profiles: async () => (await readExternalConfig(options.context.docs)).profiles,
    supervisor,
    environment,
    cwd: options.context.home,
  });
}

/**
 * 适配器与引擎额度共用同一个运行时进程监督口：Claude 会话的 Query 报给额度，探测也经它起。
 * Codex 常驻宿主（P2-6）由这里建一份交给适配器，列模型经 {@link hostedEngineModels} 复用同一进程；
 * 它的账号推送与退役报给 Codex 额度，额度读取也先问它（P2-9）。
 */
function ownedAdapters(
  supervisor: ProcessSupervisor,
  environment: Readonly<Record<string, string>>,
  home: string,
) {
  const quotas = createExternalEngineQuotas({
    supervisor,
    env: environment,
    home,
    // 额度与宿主互相引用：读额度时宿主早已建好，经闭包延后取。
    codexHosts: { onReadyHost: (read) => codexHosts.onReadyHost(read) },
  });
  const codexHosts = new CodexHosts({
    supervisor,
    env: environment,
    account: quotas.codexAccount,
  });
  const adapters = createExternalAdapters(supervisor, environment, {
    claudeQueries: quotas.claudeQueries,
    codexHosts,
  });
  return {
    adapters,
    /** 运行时门面上的两个引擎读口：来源额度（P2-10）与常驻进程上的模型目录（P2-6）。 */
    engineReads: {
      readEngineQuota: (engineId: string) => quotas.read(engineId),
      readHostedEngineModels: (engine: ExternalEngine) => hostedEngineModels(codexHosts, engine),
    },
  };
}

/**
 * 常驻进程上的模型目录（只有 Codex 有）：该用户已有可用的常驻 app-server 时直接读它，交回引擎行；
 * 没有就缺席，由列模型 control 走一次性检查进程。
 */
async function hostedEngineModels(
  codexHosts: CodexHosts,
  engine: ExternalEngine,
): Promise<readonly EngineModelRow[] | undefined> {
  if (engine.id !== 'codex') {
    return undefined;
  }
  const items = await codexHosts.models();
  return items === undefined ? undefined : codexModelRows(engine, items);
}

/** 外部 Agent 的长生命周期 runtime 由 owner 构造；组合根只实现这里列出的窄端口。 */
export function createExternalOwnedRuntime(options: ExternalOwnedRuntimeOptions) {
  const processes = ownedProcessAccess(options.processes);
  const supervisor = processes.supervisor;
  const environment = cleanEnvironment(options.env);
  const sessions = createExternalSessionPool({
    openWorkspace: options.openWorkspace,
    openSession: (workspace, sessionId) => options.openSession(workspace.workspaceId, sessionId),
  });
  const { adapters, engineReads } = ownedAdapters(supervisor, environment, options.context.home);
  // monitor 的回调与 service.notify 相互引用，必须分两步结线。
  // eslint-disable-next-line prefer-const
  let service!: ReturnType<typeof createExternalService>;
  const monitor = createExternalMonitor(options.lifecycleId, (workspaceId) =>
    service.manager.repository.list(undefined, workspaceId),
  );
  service = createExternalService({
    context: options.context,
    userId: options.userId,
    lifecycleId: options.lifecycleId,
    pid: options.pid,
    ownerAlive: options.ownerAlive,
    workspace: createNodeWorkspaceManager({
      root: externalWorktreesRootOf(options.context.layout, options.userId),
      docs: options.context.docs,
      supervisor,
      env: environment,
    }),
    adapters,
    bridgeFactory: (handler) => openConfiguredMessageBridge(handler, environment),
    ...(options.authorizeHandoff === undefined
      ? {}
      : { authorizeHandoff: options.authorizeHandoff }),
    ...(options.permissionFor === undefined ? {} : { permissionFor: options.permissionFor }),
    ...(options.publishedMessage === undefined
      ? {}
      : { publishedMessage: options.publishedMessage }),
    openSession: sessions.open,
    ...(options.observeExecution === undefined
      ? {}
      : { observeExecution: options.observeExecution }),
    ...(options.resultReady === undefined ? {} : { resultReady: options.resultReady }),
    emitWork: options.emitWork,
    notify: (task, event) => {
      monitor.record(task);
      options.notify(task, event);
    },
    audit: options.audit,
  });
  const profiles = async () => (await readExternalConfig(options.context.docs)).profiles;
  const presentationRecovery = options.presentationRecovery;
  const recovery = createExternalRecovery(() =>
    presentationRecovery === undefined
      ? service.manager.recover()
      : recoverExternalPresentation(service.manager, presentationRecovery, (task, error) =>
          options.recoveryFailed(task.id, error),
        ),
  );
  const queries = externalProfileQueries(options, supervisor, environment);
  let quiescing: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  const quiesce = (): Promise<void> => {
    service.manager.stopAccepting();
    quiescing ??= cleanupExternalResourcesConcurrently([
      () => recovery.close(),
      options.abortConversations,
      () => service.manager.dispose(),
    ]);
    return quiescing;
  };
  return Object.freeze({
    ...service,
    monitor,
    adapters,
    memberTaskRunner: createExternalMemberTaskRunner(service.manager, options.memberActivity),
    openSession: sessions.open,
    profiles,
    closeSession: sessions.closeSession,
    closeWorkspace: sessions.closeWorkspace,
    get ready() {
      return recovery.ready;
    },
    submit: createDirectSubmitter(service.manager, profiles),
    submitConversation: createConversationSubmitter(
      service.manager,
      profiles,
      options.createConversationChild,
    ),
    ...queries,
    ...engineReads,
    quiesce,
    close(): Promise<void> {
      closing ??= cleanupExternalResources([
        quiesce,
        () => disposeExternalAdapters(adapters),
        processes.close,
        () => sessions.close(),
        () => service.clearCaches(),
      ]);
      return closing;
    },
  });
}

export type ExternalOwnedRuntime = ReturnType<typeof createExternalOwnedRuntime>;

/** Host 只拿用例级端口；领域 manager、adapter 与资源关闭权留在插件生命周期内。 */
export function createExternalHostFacade(
  runtime: ExternalOwnedRuntime,
  files: ExternalFileLibrary = createExternalFileLibrary(undefined),
) {
  return Object.freeze({
    /** 文件入库端口（经插件间调用到资料库插件）；宿主准备外部输入引用时同样走它。 */
    files,
    get ready() {
      return runtime.ready;
    },
    readMonitor: (...args: Parameters<typeof runtime.monitor.read>) =>
      runtime.monitor.read(...args),
    subscribeMonitor: (...args: Parameters<typeof runtime.monitor.subscribe>) =>
      runtime.monitor.subscribe(...args),
    listTasks: (...args: Parameters<typeof runtime.manager.repository.list>) =>
      runtime.manager.repository.list(...args),
    getTask: (...args: Parameters<typeof runtime.manager.repository.get>) =>
      runtime.manager.repository.get(...args),
    readTaskInput: (...args: Parameters<typeof runtime.manager.options.journal.text>) =>
      runtime.manager.options.journal.text(...args),
    readTaskLog: (...args: Parameters<typeof runtime.manager.options.journal.read>) =>
      runtime.manager.options.journal.read(...args),
    appendTaskEvent: (...args: Parameters<typeof runtime.manager.options.journal.append>) =>
      runtime.manager.options.journal.append(...args),
    cancelTask: (...args: Parameters<typeof runtime.manager.cancel>) =>
      runtime.manager.cancel(...args),
    waitTask: (...args: Parameters<typeof runtime.manager.wait>) => runtime.manager.wait(...args),
    diffTask: (...args: Parameters<typeof runtime.manager.diff>) => runtime.manager.diff(...args),
    mergeTask: (...args: Parameters<typeof runtime.manager.merge>) =>
      runtime.manager.merge(...args),
    setHandoffsPaused: (...args: Parameters<typeof runtime.setHandoffsPaused>) =>
      runtime.setHandoffsPaused(...args),
    setContinuationPaused(
      taskId: string,
      ownerSessionId: string,
      workspaceId: string,
      paused: boolean,
    ) {
      return runtime.manager.repository.mutateOwned(
        taskId,
        ownerSessionId,
        workspaceId,
        async (task) => {
          runtime.manager.assertOwner(task);
          const next = {
            ...task,
            continuationPaused: paused,
            updatedAt: Date.now(),
            revision: task.revision + 1,
          };
          return runtime.manager.repository.save(next, {
            kind: 'state',
            at: next.updatedAt,
            data: next,
          });
        },
      );
    },
    resumePending(
      taskId: string,
      ownerSessionId: string,
      workspaceId: string,
      instructionId: string,
    ) {
      return resumeExternalDelivery(
        runtime.manager,
        taskId,
        ownerSessionId,
        workspaceId,
        instructionId,
        async () => true,
      );
    },
    readConversation: (...args: Parameters<typeof runtime.readConversation>) =>
      runtime.readConversation(...args),
    openSession: (...args: Parameters<typeof runtime.openSession>) => runtime.openSession(...args),
    submit: (...args: Parameters<typeof runtime.submit>) => runtime.submit(...args),
    submitConversation: (...args: Parameters<typeof runtime.submitConversation>) =>
      runtime.submitConversation(...args),
    memberTaskRunner: (...args: Parameters<typeof runtime.memberTaskRunner>) =>
      runtime.memberTaskRunner(...args),
    /** 引擎来源额度（`sessionEngines[].quota`，P2-10）。 */
    readEngineQuota: (...args: Parameters<typeof runtime.readEngineQuota>) =>
      runtime.readEngineQuota(...args),
    /** 常驻进程上的模型目录（P2-6）；没有可用常驻进程即缺席。 */
    readHostedEngineModels: (...args: Parameters<typeof runtime.readHostedEngineModels>) =>
      runtime.readHostedEngineModels(...args),
    changeQueue(
      taskId: string,
      ownerSessionId: string,
      action: ExternalQueueAction,
      input: Parameters<typeof changeExternalQueue>[4],
    ) {
      return changeExternalQueue(runtime.manager, taskId, ownerSessionId, action, input);
    },
  });
}

export type ExternalHostFacade = ReturnType<typeof createExternalHostFacade>;

function ownedProcessAccess(processes: ExternalOwnedRuntimeOptions['processes']): {
  readonly supervisor: ProcessSupervisor;
  readonly close: () => Promise<void>;
} {
  if (processes !== undefined) {
    return {
      supervisor: {
        launch: (options) => processes.access.launch(options),
        dispose: async () => processes.close(),
      },
      close: async () => processes.close(),
    };
  }
  const supervisor = createNodeProcessSupervisor();
  return { supervisor, close: () => supervisor.dispose() };
}

/**
 * 去掉空值的环境表。**`PATH` 不是快照，每次读都取宿主那张表的现值**：这份表随用户作用域
 * 打开一次、用到进程结束，而桌面宿主就绪后才回填用户 shell 的 `PATH`，先打开的话这里会一直
 * 停在最小表上，装在用户目录的命令行工具全部判成未安装。
 */
export function cleanEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> {
  const clean = Object.fromEntries(
    Object.entries(environment).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  if (Object.hasOwn(clean, 'PATH')) {
    Object.defineProperty(clean, 'PATH', {
      enumerable: true,
      get: () => environment['PATH'] ?? '',
    });
  }
  return clean;
}
