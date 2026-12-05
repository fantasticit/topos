import type { ProcessContext, WorkspaceContext } from '@topos/core';
import type { DuplexProcess, ProcessLaunch, ProcessSupervisor } from '@topos/plugin-node-api';

import { createExternalAdapters, disposeExternalAdapters } from '../adapters.js';
import { createExternalFileLibrary, type ExternalFileLibrary } from '../file-library.js';
import { createDirectSubmitter } from '../direct.js';
import {
  cleanupExternalResources,
  cleanupExternalResourcesConcurrently,
  createExternalRecovery,
  createExternalSessionPool,
} from '../runtime-lifecycle.js';
import { createExternalService, type ExternalServiceOptions } from '../service.js';
import { changeExternalQueue, type ExternalQueueAction } from '../task-queue.js';
import { createExternalEngineQuotas } from '../quota/engine-quotas.js';
import { createEngineUsageLimits } from '../quota/usage-limits.js';
import { codexModelRows, type EngineModelRow } from '../engine/engine-models.js';
import type { ExternalEngine } from '../engine/engines.js';
import { CodexHosts } from '../providers/codex-thread.js';
import { CodexToolBridge } from '../providers/codex-tool-bridge.js';
import { createLocalEnginesTaskChangeFeed } from '../task-change-feed.js';
import type { ExternalTask } from '../task-types.js';
import { prepareCodexHome, withCodexHome } from './codex-home.js';
import { codexHomeOf } from './data-dirs.js';
import { createNodeProcessSupervisor } from './supervisor.js';
import { createNodeWorkspaceManager } from './workspace.js';

type ServicePorts = Pick<
  ExternalServiceOptions,
  | 'userId'
  | 'lifecycleId'
  | 'pid'
  | 'ownerAlive'
  | 'openSession'
  | 'observeExecution'
  | 'resultReady'
  | 'emitWork'
  | 'notify'
  | 'audit'
  | 'permissionFor'
  | 'toolsFor'
>;

export interface ExternalOwnedRuntimeOptions extends ServicePorts {
  readonly context: ProcessContext;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 组合根交来的运行请求进程作用域（`local-engines-runtime`）；缺席时退回本机进程监督。 */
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
}

/** 呈现之外的全部端口：本插件拼上会话输入（`session-input/`）之后交给呈现那一层。 */
export type ExternalRuntimeBaseOptions = Omit<
  ExternalOwnedRuntimeOptions,
  'observeExecution' | 'resultReady'
>;

/**
 * 组合根交来的那一半：会话与工作区打开、审计、工作项帧等宿主 I/O。呈现经平台呈现端口自建；
 * 任务状态汇报、越界权限与会话工具经平台会话控制端口自建（`session-input/`），都不由宿主实现。
 */
export type ExternalRuntimeHostOptions = Omit<
  ExternalRuntimeBaseOptions,
  'notify' | 'abortConversations' | 'permissionFor' | 'toolsFor'
>;

/**
 * 适配器与引擎额度共用同一个运行时进程监督口：Claude 会话的 Query 报给额度，探测也经它起。
 * Codex 常驻宿主（P2-6）由这里建一份交给适配器，列模型经 {@link hostedEngineModels} 复用同一进程；
 * 它的账号推送与退役报给 Codex 额度，额度读取也先问它（P2-9）。Codex 的本机工具桥与常驻宿主
 * 同寿命：这里建，运行时收场时关；第一条会话登记前它不监听。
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
  const toolBridge = new CodexToolBridge();
  const codexHosts = new CodexHosts({
    supervisor,
    env: environment,
    account: quotas.codexAccount,
    toolBridge,
  });
  const adapters = createExternalAdapters(supervisor, environment, {
    claudeQueries: quotas.claudeQueries,
    codexHosts,
  });
  const usageLimits = createEngineUsageLimits({ quotas: quotas.usageLimitQuotas });
  return {
    adapters,
    usageLimits,
    toolBridge,
    /** 运行时门面上的引擎读口：来源额度（P2-10）、常驻进程上的模型目录（P2-6）与用量上限（C4-1）。 */
    engineReads: {
      readEngineQuota: (engineId: string) => quotas.read(engineId),
      readUsageLimit: (engineId: string) => usageLimits.read(engineId),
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

/** 任务的修订号一前进，就按工作区发一次失效；同一修订号的流式事件不重复发。 */
function taskChangeFeed(epoch: string) {
  const feed = createLocalEnginesTaskChangeFeed(epoch);
  const revisions = new Map<string, number>();
  const versions = new Map<string, number>();
  return {
    subscribe: feed.subscribe,
    record(task: ExternalTask): void {
      if ((revisions.get(task.id) ?? -1) >= task.revision) {
        return;
      }
      revisions.set(task.id, task.revision);
      const version = (versions.get(task.workspaceId) ?? 0) + 1;
      versions.set(task.workspaceId, version);
      feed.publish(task.workspaceId, version);
    },
  };
}

/** 本插件的长生命周期 runtime 由 owner 构造；组合根只实现这里列出的窄端口。 */
export function createExternalOwnedRuntime(options: ExternalOwnedRuntimeOptions) {
  const processes = ownedProcessAccess(options.processes);
  // 常驻进程、单轮执行、额度与常驻进程上的列模型都经这一个监督口起 Codex，私有目录在这一处带上。
  const codexHome = codexHomeOf(options.context.layout, options.userId);
  const supervisor = withCodexHome(processes.supervisor, () =>
    prepareCodexHome(codexHome, options.env),
  );
  const environment = cleanEnvironment(options.env);
  const sessions = createExternalSessionPool({
    openWorkspace: options.openWorkspace,
    openSession: (workspace, sessionId) => options.openSession(workspace.workspaceId, sessionId),
  });
  const { adapters, usageLimits, engineReads, toolBridge } = ownedAdapters(
    supervisor,
    environment,
    options.context.home,
  );
  const changes = taskChangeFeed(options.lifecycleId);
  const service = createExternalService({
    context: options.context,
    userId: options.userId,
    lifecycleId: options.lifecycleId,
    pid: options.pid,
    ownerAlive: options.ownerAlive,
    workspace: createNodeWorkspaceManager({ docs: options.context.docs }),
    adapters,
    ...(options.permissionFor === undefined ? {} : { permissionFor: options.permissionFor }),
    ...(options.toolsFor === undefined ? {} : { toolsFor: options.toolsFor }),
    openSession: sessions.open,
    ...(options.observeExecution === undefined
      ? {}
      : { observeExecution: options.observeExecution }),
    ...(options.resultReady === undefined ? {} : { resultReady: options.resultReady }),
    usageLimits,
    emitWork: options.emitWork,
    notify: (task, event) => {
      changes.record(task);
      options.notify(task, event);
    },
    audit: options.audit,
  });
  const recovery = createExternalRecovery(() => service.manager.recover());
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
    adapters,
    openSession: sessions.open,
    closeSession: sessions.closeSession,
    closeWorkspace: sessions.closeWorkspace,
    get ready() {
      return recovery.ready;
    },
    submit: createDirectSubmitter(service.manager),
    subscribeTaskChanges: changes.subscribe,
    ...engineReads,
    quiesce,
    close(): Promise<void> {
      closing ??= cleanupExternalResources([
        quiesce,
        () => disposeExternalAdapters(adapters),
        () => toolBridge.dispose(),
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
    listTasks: (...args: Parameters<typeof runtime.manager.repository.list>) =>
      runtime.manager.repository.list(...args),
    getTask: (...args: Parameters<typeof runtime.manager.repository.get>) =>
      runtime.manager.repository.get(...args),
    appendTaskEvent: (...args: Parameters<typeof runtime.manager.options.journal.append>) =>
      runtime.manager.options.journal.append(...args),
    cancelTask: (...args: Parameters<typeof runtime.manager.cancel>) =>
      runtime.manager.cancel(...args),
    waitTask: (...args: Parameters<typeof runtime.manager.wait>) => runtime.manager.wait(...args),
    openSession: (...args: Parameters<typeof runtime.openSession>) => runtime.openSession(...args),
    submit: (...args: Parameters<typeof runtime.submit>) => runtime.submit(...args),
    /** 任务变化主题（界面据它重读自己的任务）。 */
    subscribeTaskChanges: (...args: Parameters<typeof runtime.subscribeTaskChanges>) =>
      runtime.subscribeTaskChanges(...args),
    /** 引擎来源额度（`sessionEngines[].quota`，P2-10）。 */
    readEngineQuota: (...args: Parameters<typeof runtime.readEngineQuota>) =>
      runtime.readEngineQuota(...args),
    /** 上一轮撞了账号用量上限的登记（C4-1）；没有即缺席。 */
    readUsageLimit: (...args: Parameters<typeof runtime.readUsageLimit>) =>
      runtime.readUsageLimit(...args),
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
