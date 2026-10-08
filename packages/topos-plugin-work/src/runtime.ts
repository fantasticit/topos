/**
 * 工作项插件**接进一次运行**的那几样：配置口袋、存储的唯一实例、每步注入、起跑前回收。
 *
 * ## 为什么工作项存储由本模块**按运行记忆**，而不是由 core 递过来
 *
 * 它此前是 `ToolSuite.workStore`：core 在 `createToolSuite` 内部造出来、包两层，
 * 再顺着 `ToolExtensionContext` / `AgentExtensionContext` 递给各扩展。那条路要求
 * **core 认识 `WorkStore` 这个类型**，而这正是本次外置要去掉的最后一根线。
 *
 * 同一性的要求一个字没变，只是换了个人回答：
 *
 *  - 工作项四件套、流程实例化、子代理账本、作业收尾、每步注入——**必须是同一个实例**。
 *    各造一份的话，两份 `previous` 基线互不知情，一方写完另一方下次 diff 会把早就存在
 *    的项报成一次刚发生的 `added`；派发那一层同理，裸的那一份**一帧都发不出去**。
 *  - 于是这里按 `RunContext` 记一份包装存储（`WeakMap`，运行没了就跟着回收）。**键是运行
 *    而不是会话**：登记册、沙箱策略、事件出口全是按运行的，跨运行复用等于把上一轮的事件
 *    出口接到这一轮的写入上。底层写协调器则按进程与工作区目录共享，避免两份运行包装器同时
 *    追加互斥终态而破坏事件流。
 *
 * **第一次调用时的配置说了算**：同一次运行只有一份 `AgentConfig`（`createAgent` 收的
 * 就是它），因此这不是一个会被踩到的歧义；写下来是因为 `WeakMap` 让它不再显而易见。
 */
import { AGENT_PRE_STEP, pluginPromptFlag } from '@topos/core';
import type {
  AgentConfig,
  AgentEventSink,
  Disposer,
  RunContext,
  SectionOrigin,
  Tool,
  ToolExtension,
} from '@topos/core';
import {
  runContribution,
  type PluginExtensionSlotAccess,
  type PluginRunAttachment,
  type PluginRunAttachmentContext,
  type PluginRunContribution,
} from '@topos/plugin-node-api';
import {
  RUN_INTERCEPTOR_ORDERS,
  type AgentExtension,
  type RunInterceptorContext,
} from '@topos/core/extension';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

import { claimingWorkStore } from './claim.js';
import { dispatchingWorkStore } from './dispatch.js';
import { createWorkExecutorScopeFromSlots } from './executor-provider-scope.js';
import type { StalledWorkDispatch, WorkExecutorAccess } from './executors.js';
import { rollbackStalledWorkDispatch, type StalledWorkRollback } from './stalled-dispatch.js';
import { createJobManager, type JobManager } from './job.js';
import { workRootOf } from './path.js';
import { workFrame } from './frames.js';
import { publishingWorkStore } from './publish.js';
import { reclaimOrphanWork } from './reclaim.js';
import { createWorkSettler } from './settle.js';
import {
  createWorkMutationCoordinator,
  createWorkStore,
  type WorkMutationCoordinator,
} from './store.js';
import { applyWorkOperation } from './tree.js';
import { createWorkTools } from './tools.js';
import type { WorkAssigneeContribution, WorkOperationGate } from './tools.js';
import { WORK_NAMESPACE } from './types.js';
import type { WorkId, WorkItem, WorkStore } from './types.js';
import { injectWorkView } from './view.js';
// 本包的 id 取自线上契约那一份：提示词目录的来源标识与事件类型用的是同一个字符串。
import { WORK_PLUGIN_ID } from './wire/events.js';
import { workFocusEvent } from './wire/view.js';

/** 标准插件目录为本包合成的能力标志；两节提示词共享同一个开关。 */
export const WORK_CATALOG_PROMPT_FLAG = pluginPromptFlag(WORK_PLUGIN_ID);

/**
 * 配置口袋里的键。**由本包导出成常量**，组合根引它而不是抄一遍字面量——
 * 抄错的后果是整块能力安静地不装。
 *
 * 值取自 `WORK_NAMESPACE`：它与本包扩展事件的线上前缀是**同一个串**（理由写在那里）。
 */
export const WORK_CONFIG_KEY = WORK_NAMESPACE;

/** 旧静态装配使用的工作项标志；标准目录装配使用 {@link WORK_CATALOG_PROMPT_FLAG}。 */
export const WORK_PROMPT_FLAG = 'work';

/**
 * 旧静态装配使用的审批标志；标准目录装配与工作项共享目录能力标志。
 *
 * **它跟着工作项走，不留在 core**：那一节从头到尾讲的是"需要审批的工作项，顺序是
 * 先登记为等待审批的受阻，再进入进行中"——没有工作项面的部署读到它，得到的是一段
 * 关于自己没有的东西的指令。它此前留在 core 的判据是 `work && (permission || ask)`，
 * 而 `work` 这个词从 core 消失之后，留在那边只剩两条路：要么删掉 `work &&`
 * （于是没装工作项的部署也会看到它，即「装配出一段撒谎的提示词，不响」），
 * 要么把它搬过来。搬过来。
 *
 * order 从 26 挪到 51，**相对次序一字未变**（此前 24 < 26 < 33/34/35，
 * 现在 50 < 51 < 64/66/68），净效果与其余能力节一致：整体移到安全约束节之后。
 */
export const APPROVAL_PROMPT_FLAG = 'approval';

/** 视图注入失败的留痕码。结构化，消费者据它分流，不必匹配文案。 */
export const WORK_INJECT_FAILED_CODE = 'topos.work.inject-failed';

/** 孤儿工作项回收失败的留痕码。 */
export const ORPHAN_RECLAIM_FAILED_CODE = 'topos.work.orphan-reclaim-failed';

export class WorkGenerationSnapshotMismatchError extends Error {
  readonly code = 'WORK_GENERATION_SNAPSHOT_MISMATCH';

  constructor() {
    super('Work 运行贡献的物化快照不属于当前 generation。');
    this.name = 'WorkGenerationSnapshotMismatchError';
  }
}

/**
 * 本次运行的工作项面配置。**不给这个键即整块不装**——工作项会改变模型的行为方式
 * （它会开始拆解、标记、汇报），那是部署方要显式选择的东西。
 */
export interface WorkConfig {
  /** 覆盖存储。宿主自己接管工作项存储（换成远程服务、或与自家任务系统对接）时用它。 */
  readonly store?: WorkStore | undefined;
  /**
   * 运行时实例标识。**给了才盖章、也才做孤儿回收**——没有它就分不清「别的实例正握着
   * 这一项」和「上一个实例死了没来得及收场」，而猜错的代价是杀掉正在干的活。
   *
   * 两件事共用这一个条件，不拆成两个开关：只盖章不回收等于白记，只回收不盖章等于恒为
   * 空表（那正是本字段落地之前产线上的实况）。
   */
  readonly lifecycleId?: string | undefined;
  /** Work 自己的运行附件从消费槽汇总出的只读执行入口；平台不得具体化。 */
  readonly executorAccess?: WorkExecutorAccess | undefined;
  /** 能力块贡献的执行者支（团队的 `member` 就是一条）。 */
  readonly assignees?: readonly WorkAssigneeContribution[] | undefined;
  /** 逐次操作的闸（编排权就是一条）。不给即不判。 */
  readonly gate?: WorkOperationGate | undefined;
}

/**
 * 本包从 `AgentConfig` 上只读这两样。
 *
 * 抽成窄接口而不是收整份配置，与 core 的 `PromptCapabilityConfig` 同一条理由：
 * 让本模块不必拖进整份运行配置，也让"它到底看了什么"一眼数得清。
 */
export type WorkHostConfig = Pick<Partial<AgentConfig>, 'events' | 'extensions'>;

/** 取本次运行的工作项配置。**认不出即整块不装**，与 `preview.seam` 那条降级同形。 */
export function workConfigOf(config: WorkHostConfig): WorkConfig | undefined {
  return config.extensions?.[WORK_CONFIG_KEY] as WorkConfig | undefined;
}

function stalledNotice(
  stalled: StalledWorkDispatch,
  result: StalledWorkRollback,
): Parameters<AgentEventSink>[0] {
  if (result.kind === 'settled') {
    return {
      type: 'notice',
      level: 'warn',
      code: 'topos.work.executor-stalled',
      message: `工作项 ${stalled.workId} 未能启动，已记为失败：${stalled.message}`,
    };
  }
  if (result.kind === 'skipped') {
    let state = '状态或负责人已经变化';
    if (result.code === 'running') {
      state = '执行活动仍在运行';
    } else if (result.code === 'unknown') {
      state = '无法确认执行活动已经停止';
    }
    return {
      type: 'notice',
      level: 'warn',
      code: 'topos.work.executor-stalled.rollback-skipped',
      message: `工作项 ${stalled.workId} 未能启动（${stalled.message}）；${state}，未改写当前状态。`,
    };
  }
  return {
    type: 'notice',
    level: 'warn',
    code: 'topos.work.executor-stalled.rollback-rejected',
    message: `工作项 ${stalled.workId} 未能启动（${stalled.message}），失败终态也未能写入：${result.message}`,
  };
}

function safelyEmit(events: AgentEventSink, event: Parameters<AgentEventSink>[0]): void {
  try {
    events(event);
  } catch {
    // 诊断出口本身失败不能形成 detached rejection，也不能再次递归向同一出口报告。
  }
}

function workExecutorNotices(
  events: AgentEventSink,
  storeForRollback: () => WorkStore | undefined,
) {
  const pending = new Set<Promise<void>>();
  const track = (operation: Promise<void>): void => {
    pending.add(operation);
    void operation.finally(() => pending.delete(operation)).catch(() => undefined);
  };
  return {
    onStalled: (stalled: StalledWorkDispatch) => {
      track(
        (async () => {
          try {
            const store = storeForRollback();
            const result =
              store === undefined
                ? { kind: 'rejected' as const, message: '任务清单未装配' }
                : await rollbackStalledWorkDispatch(store, stalled);
            safelyEmit(events, stalledNotice(stalled, result));
          } catch (error) {
            safelyEmit(
              events,
              stalledNotice(stalled, { kind: 'rejected', message: messageOf(error) }),
            );
          }
        })(),
      );
    },
    onCancelFailed: (workId: string, error: unknown) => {
      safelyEmit(events, {
        type: 'notice',
        level: 'warn',
        code: 'topos.work.executor-cancel-failed',
        message: `工作项 ${workId} 的执行进程未能停止：${messageOf(error)}`,
      });
    },
    async drain(): Promise<void> {
      while (pending.size > 0) {
        await Promise.allSettled([...pending]);
      }
    },
  };
}

export interface WorkRuntimeResources {
  readonly scope: Awaited<ReturnType<typeof createWorkExecutorScopeFromSlots>>;
  readonly jobs: ReturnType<typeof createJobManager> | undefined;
  readonly notices: ReturnType<typeof workExecutorNotices>;
}

export async function closeWorkRuntimeResources(resources: WorkRuntimeResources): Promise<void> {
  const errors: unknown[] = [];
  for (const close of [
    () => resources.scope.close(),
    () => resources.jobs?.close(),
    () => resources.notices.drain(),
  ]) {
    try {
      await close();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `Work 运行附件释放失败：${String(errors.length)} 项。`);
  }
}

/**
 * 工作项存储：两条流都落在 `<ws>/work/` 下。**裸的那一份**（没包发布层、没包派发层）。
 *
 * 转出它是给**独立使用某个上层面**的场合用的：子代理面不经 `createToolSuite` 单独装配
 * 时，账本仍然要有一棵树可写——那条路此前就在（`composition/subagent-suite.ts` 的
 * `publishedWorkStore`），外置之后它够不着 core 的内部函数，只能由本包转出。
 * **绝大多数调用方要的是 `workStoreFor`**：那一份按运行记忆、包过两层。
 *
 *
 * 会话作用域的项走 `session-<sid>` 这条流，**不进会话日志**——`SessionEvent` 是封闭
 * 联合，`SessionLog.records()` 的返回类型据此写死，往那条流里塞工作项记录会让那句
 * 类型变成谎话，且没有任何东西会报错。两条流的落点因此都在工作项自己的目录下。
 */
export function createWorkStoreFor(run: RunContext): WorkStore {
  const workspace = run.session.workspace;
  const root = workRootOf(workspace.scope.dir);
  const store = workspace.process.storage.createEventStore(root);
  return createWorkStore({
    session: {
      sessionId: run.session.sessionId,
      streamId: `session-${run.session.sessionId}`,
      store,
    },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
    coordinator: workCoordinatorFor(run, root),
  });
}

const workCoordinators = new WeakMap<object, Map<string, WorkMutationCoordinator>>();

function workCoordinatorFor(run: RunContext, root: string): WorkMutationCoordinator {
  const processContext = run.session.workspace.process;
  const byRoot = workCoordinators.get(processContext) ?? new Map<string, WorkMutationCoordinator>();
  workCoordinators.set(processContext, byRoot);
  const resolved = path.resolve(root);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const found = byRoot.get(key);
  if (found !== undefined) {
    return found;
  }
  const created = createWorkMutationCoordinator();
  byRoot.set(key, created);
  return created;
}

const stores = new WeakMap<RunContext, WorkStore>();
const NO_EXTENSION_SLOTS: PluginExtensionSlotAccess = Object.freeze({ consumers: () => [] });

function scopeGuardedWorkStore(
  store: WorkStore,
  access: WorkExecutorAccess,
  run: RunContext,
): WorkStore {
  const assertActive = (): void => {
    run.signal.throwIfAborted();
    access.registered();
  };
  return {
    async load(): Promise<readonly WorkItem[]> {
      assertActive();
      return await store.load();
    },
    async apply(operations) {
      assertActive();
      return await store.apply(operations);
    },
  };
}

/**
 * 这次运行那**一份**工作项存储，已经包过盖章层、发布层与派发层。没配工作项面时是
 * `undefined`。
 *
 * 从外往里是 `claiming → dispatching → publishing → 裸的那一份`。**三层里只有一处
 * 顺序是硬的，另一处不是**——这段注释此前把两者都说成了裁决，那是假的：
 *
 *  - **盖章（`claim.ts`）搁哪一层都一样。** 它是一层**纯粹的操作改写**：给
 *    `update → in_progress` 那一条补上 `lifecycleId`，然后原样往下传。只要它在这条链
 *    上的**任意**一环，改写都会一路传到裸的那一份，落盘的记录照样带着持有者；而另外
 *    两层既不读这个字段、也不动操作数组（`publish.ts` 的增量取自 `result.items`，
 *    `dispatch.ts` 的 `entryTargets` 只看 `kind` 与 `status`）。
 *
 *    **实测**：把它挪到最内层（`claimingWorkStore` 直接包裸的那一份），本包
 *    用例**一条都不红**。所以这一处**没有用例守着，也写不出守得住它的用例**——
 *    真没有可观测的差别。排成现在这样只有一条软理由：盖章是唯一会改写操作的一层，
 *    放在最外面，下面每一层看到的就都是**将要落盘的那一批**，将来某一层想读
 *    `operation.lifecycleId` 时不必先搞清自己站在改写的哪一侧。
 *
 *  - **派活包在发帧外面这一处是硬的**，而且此前那句「发在外派在内」把自己的代码说反了
 *    （`dispatchingWorkStore({ store: published })`——发帧才是里面那层）。真正的性质是
 *    **帧先出、活后起**：`dispatch.ts` 先 `await` 内层的 `apply`（发帧在那里面完成），
 *    回来之后才调执行体。反过来包的话，一条 `member.started` 会跑在"这一项进了进行中"
 *    那一帧**前面**，界面上就是"某个成员正在做一件还没开始的事"。
 *    这一条现在由 `test/store-layer-order.test.ts` 钉着（把两层对调，它当场红）。
 */
export function workStoreFor(run: RunContext, config: WorkHostConfig): WorkStore | undefined {
  const work = workConfigOf(config);
  if (work === undefined) {
    return undefined;
  }
  const hit = stores.get(run);
  if (hit !== undefined) {
    return hit;
  }
  const raw = work.store ?? createWorkStoreFor(run);
  const published =
    config.events === undefined ? raw : publishingWorkStore({ store: raw, emit: config.events });
  const executors = work.executorAccess;
  const dispatching =
    executors === undefined
      ? published
      : dispatchingWorkStore({ store: published, registry: executors });
  /*
   * **装配条件与 `workAgentExtension` 是同一个**（都盯着 `lifecycleId`）：不给它的部署
   * 既不盖章也不回收。两处条件不同的话会出现"盖了章没人收"或"要收却没章"这种中间态，
   * 而两种中间态的现象一模一样——一条永远停在进行中的项。
   */
  const claiming =
    work.lifecycleId === undefined
      ? dispatching
      : claimingWorkStore({ store: dispatching, lifecycleId: work.lifecycleId });
  const scoped =
    executors === undefined ? claiming : scopeGuardedWorkStore(claiming, executors, run);
  stores.set(run, scoped);
  return scoped;
}

function createRunJobs(
  context: PluginRunAttachmentContext,
  config: () => Readonly<Partial<AgentConfig>>,
): JobManager | undefined {
  const workspace = context.run.session.workspace;
  const shell = context.config.shell;
  if (context.config.bashTool === false || shell === undefined || shell.length === 0) {
    return undefined;
  }
  return createJobManager({
    runner: workspace.process.runner,
    blobs: workspace.process.blobs,
    cwd: workspace.scope.root,
    env: context.config.env ?? {},
    shell,
    onFinished: async (outcome, attempt) => {
      const active = config();
      const store = workStoreFor(context.run, active);
      if (store === undefined) {
        safelyEmit(context.events, {
          type: 'notice',
          level: 'warn',
          code: 'topos.work.settlement-rejected',
          message: `工作项 ${outcome.workId} 的执行结果未能写回任务清单：任务清单未装配`,
        });
        return;
      }
      await createWorkSettler({
        store,
        ...(active.events === undefined ? {} : { emit: active.events }),
        onRejected: (rejection) => {
          context.events({
            type: 'notice',
            level: 'warn',
            code: 'topos.work.settlement-rejected',
            message: `工作项 ${rejection.workId} 的执行结果未能写回任务清单：${rejection.message}`,
          });
        },
      }).settleJob(attempt, outcome);
    },
  });
}

async function createRunExecutorScope(
  context: PluginRunAttachmentContext,
  jobs: JobManager | undefined,
  notices: ReturnType<typeof workExecutorNotices>,
) {
  return await createWorkExecutorScopeFromSlots(context.extensionSlots ?? NO_EXTENSION_SLOTS, {
    run: context.run,
    config: context.config,
    ...(jobs === undefined
      ? {}
      : {
          executors: {
            job: {
              start: (item: WorkItem) => void jobs.start(item),
              isRunning: (item: WorkItem) => jobs.isRunning(item),
              cancel: (item: WorkItem) => void jobs.cancel(item),
            },
          },
        }),
    ...notices,
    onDisposeFailed: (pluginId, error) => {
      context.events({
        type: 'notice',
        level: 'warn',
        code: 'topos.work.executor-dispose-failed',
        message: `插件 ${pluginId} 的工作项执行体未能释放：${messageOf(error)}`,
      });
    },
  });
}

async function rollbackRunSetup(
  error: unknown,
  jobs: JobManager | undefined,
  notices: ReturnType<typeof workExecutorNotices>,
): Promise<never> {
  const cleanupErrors: unknown[] = [];
  for (const cleanup of [() => jobs?.close(), () => notices.drain()]) {
    try {
      await cleanup();
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
  }
  if (cleanupErrors.length > 0) {
    throw new AggregateError(
      [error, ...cleanupErrors],
      `Work 运行附件装配失败，且局部回滚期间发生 ${String(cleanupErrors.length)} 个错误。`,
      { cause: error },
    );
  }
  throw error;
}

async function attachWorkRun(
  ownerId: string,
  context: PluginRunAttachmentContext,
): Promise<PluginRunAttachment> {
  const work = workConfigOf(context.config);
  if (work === undefined) {
    return { config: context.config, close() {} };
  }
  if (work.lifecycleId !== ownerId) {
    throw new WorkGenerationSnapshotMismatchError();
  }
  let attachedConfig: Readonly<Partial<AgentConfig>> = context.config;
  const notices = workExecutorNotices(context.events, () =>
    workStoreFor(context.run, attachedConfig),
  );
  const jobs = createRunJobs(context, () => attachedConfig);
  const scope = await createRunExecutorScope(context, jobs, notices).catch((error: unknown) =>
    rollbackRunSetup(error, jobs, notices),
  );
  const ownedWork: Record<string, unknown> = { ...work };
  delete ownedWork.assignees;
  delete ownedWork.gate;
  attachedConfig = {
    ...context.config,
    extensions: {
      ...context.config.extensions,
      [WORK_CONFIG_KEY]: {
        ...ownedWork,
        executorAccess: scope.registry,
        ...(scope.coordination?.assignees === undefined
          ? {}
          : { assignees: scope.coordination.assignees }),
        ...(scope.coordination?.gate === undefined ? {} : { gate: scope.coordination.gate }),
      },
    },
  };
  let closing: Promise<void> | undefined;
  return {
    config: attachedConfig,
    ready: async (agent, finalConfig) => await scope.ready(agent, finalConfig),
    close: async () => {
      closing ??= closeWorkRuntimeResources({ scope, jobs, notices });
      await closing;
    },
  };
}

/** Work 是执行器消费槽的唯一聚合所有者；组合根只负责传递通用槽访问器。 */
export function workRunContribution(): PluginRunContribution {
  const ownerId = randomUUID();
  return runContribution({
    materialize: () => ({ extensions: { [WORK_CONFIG_KEY]: { lifecycleId: ownerId } } }),
    attach: (context) => attachWorkRun(ownerId, context),
  });
}

/**
 * 工作项四件套的工具贡献。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：它要与每步注入、流程实例化、子代理账本
 * **共用同一份存储**，而那一份只有拿到 `RunContext` 才建得出来（见文件头）。
 */
export function workToolExtension(): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    const work = workConfigOf(config);
    const store = workStoreFor(run, config);
    if (work === undefined || store === undefined) {
      return [];
    }
    return createWorkTools({
      store,
      registeredAssignees: work.executorAccess?.registered() ?? [],
      ...(work.assignees === undefined ? {} : { assignees: work.assignees }),
      ...(work.gate === undefined ? {} : { gate: work.gate }),
    });
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 工作项视图的每步注入：挂在**请求前**拦截点上，主循环一行不改。
 *
 * 三处取舍：
 *  1. **在 `next()` 之前注入**。视图要出现在这一步的模型历史里，晚一步就等于让模型
 *     带着上一轮的计划做决定。
 *  2. **注入是幂等的**（`view.ts` 按内容指纹判定）。树没变就不写——否则每一步
 *     都在制造新的冗余快照，而自动压缩省下的空间会被它们吃回去。
 *  3. **注入失败不终止轮次**。清单没刷新最坏是模型少看一眼计划，把轮次打死则是
 *     凭空多出来的损失。失败经通知事件如实说出来。
 */
function attachWorkInjection({ run, config }: RunInterceptorContext): Disposer | undefined {
  const store = workStoreFor(run, config);
  if (store === undefined) {
    return undefined;
  }
  const log = run.session.log;
  const bus = run.session.workspace.process.registry.events;
  /*
   * 上一帧焦点说的是哪一项。**只在它变了的时候发**——协议那边写着焦点几乎每步都动，
   * 但"每步都动"不等于"每步都换了项"，同一项重复发就是纯字节浪费。
   *
   * 初值 `undefined` 与"当前没有焦点"是同一个值，因此空树那一步一帧都不发；
   * 焦点从有到无（全部终结）时会发一帧不带标识的，那正是协议里"缺省即没有焦点"的写法。
   */
  let lastFocus: WorkId | undefined;
  return bus.use(AGENT_PRE_STEP, async (payload, next) => {
    // 与记忆注入同一条纪律：拦截器在进程级总线上，不认自己那次运行的话，
    // 并发的另一次运行会把它的计划刷进本运行的日志。
    if (payload.runId !== run.runId) {
      return next();
    }
    try {
      const { view } = await injectWorkView({
        log,
        items: await store.load(),
        audience: { runId: run.runId },
      });
      /*
       * `work.focus` 的**唯一生产者**（次版本 8 引入，此前全仓零生产者，界面上那个
       * 焦点标记从来没亮过）。
       *
       * 发在这里而不是发布器里，理由写在协议的 `WorkFocusEvent` 上：焦点
       * **不能由「哪一项是 `in_progress`」反推**（可并行的一层里进行中的项不止一个，
       * 而焦点按定义只有一个），而发布器手里只有一份工作项集合，要造焦点就只能走
       * 那条被点名否掉的反推。真正的焦点在这一层已经算好了——`view.ts` 的
       * `resolveFocus` 每一步都算它，算出来的那一项在注入正文里被标成「当前焦点」。
       *
       * 于是**模型看到的焦点与界面看到的焦点是同一个**，来源只有一处。
       */
      if (view.focusId !== lastFocus) {
        lastFocus = view.focusId;
        config.events?.(workFrame(workFocusEvent(lastFocus)));
      }
    } catch (error) {
      config.events?.({
        type: 'notice',
        level: 'warn',
        code: WORK_INJECT_FAILED_CODE,
        message: `刷新工作项视图失败，本步按上一份计划继续：${messageOf(error)}`,
      });
    }
    return next();
  });
}

/** 每步注入那一条拦截器，座次仍来自 core 的公示表（跨块约束不许有第二份出处）。 */
export const workInjectionInterceptor = Object.freeze({
  id: 'work-injection',
  order: RUN_INTERCEPTOR_ORDERS['inject-early'],
  attach: attachWorkInjection,
});

/**
 * 起跑之前先收掉上一个实例留下的孤儿工作项。
 *
 * **顺序有意如此：先回收，再干活。** `layer-busy` 认的是 `in_progress`，一批没人收场
 * 的孤儿会挡住新项，而现象是「模型建了个项，说有人占着位，但那个人早就不在了」。
 *
 * **挡住的到底是谁，两档不同**（`gates.ts` 的 D4）：没有实例身份的孤儿挡的是**同一层**；
 * 而带 `ref` 的（成员项）完全退出层锁，它挡的是**那一位**——且 `busyPeer` 扫的是整份
 * 索引，因此那一位在**整个工作区范围**内一件新活都接不了。后一种更隐蔽：同层其余项
 * 照常推进，屏幕上只有那一位恒显示"未开始"。
 *
 * **不传 `jobs`。** 孤儿按定义握在**别的**实例手里，那些进程随那个实例一起没了，
 * 本进程没有可掐的东西；而本进程刚起来，自己的 `JobManager` 里本来就是空的。
 * 真正需要掐进程的是级联取消那条路，现在由执行体注册表的 `cancel` 回答。
 *
 * **失败不挡起跑。** 回收是清理，不是前提；一次写入被拒不该让这次运行起不来。
 */
async function reclaimOrphans(
  run: RunContext,
  config: WorkHostConfig,
  lifecycleId: string,
): Promise<void> {
  const store = workStoreFor(run, config);
  if (store === undefined) {
    return;
  }
  const notify = (message: string): void => {
    config.events?.({ type: 'notice', level: 'warn', code: ORPHAN_RECLAIM_FAILED_CODE, message });
  };
  try {
    await reclaimOrphanWork({
      store,
      lifecycleId,
      onFailure: (failure) => {
        notify(`回收孤儿工作项 ${failure.workId} 失败：${failure.message}`);
      },
    });
  } catch (error) {
    notify(`回收孤儿工作项整批失败，本次运行照常起跑：${messageOf(error)}`);
  }
}

/**
 * 起跑前收孤儿工作项。**不给 `lifecycleId` 即整块不装**（分不清孤儿与在跑的活）。
 *
 * 它此前是 core 的 `BUILTIN_AGENT_EXTENSIONS` 三条之一；搬过来一行未改，
 * 只是回收用的存储从 `config.work.store ?? createWorkStoreFor(run)` 换成了
 * **本次运行那一份**——顺手补上了那边记着的一条账：孤儿回收的写入此前发不出
 * `work.delta`，界面上那几条被收成 `failed` 的项要等下一次 `work_*` 调用才追上。
 */
export function workAgentExtension(): AgentExtension {
  return ({ run, config }) => {
    const lifecycleId = workConfigOf(config)?.lifecycleId;
    if (lifecycleId === undefined) {
      return undefined;
    }
    return { prepare: () => reclaimOrphans(run, config, lifecycleId) };
  };
}

/**
 * 本包自带的提示词节所在目录（`50-work.md` / `51-approval.md`）。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `prompts/`（与 core 的 `BUILTIN_PROMPTS_DIR` 同一手法）。
 */
export const WORK_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`，因此这件事不能留给组合根自己拼**：缺省是核心来源，
 * 而核心来源允许的区间是 [0, 99]——也就是说，一个宿主写 `{ dir: WORK_PROMPTS_DIR }`
 * 而忘了 `origin`，本包一节声称 `order: 10` 的提示词会被照单收下，插到安全约束节
 * **之前**，且没有任何一处报错。区间约束不是"多写一个字段"，那一行就是那道闸本身。
 */
export function workPromptDir(): { readonly dir: string; readonly origin: SectionOrigin } {
  return { dir: WORK_PROMPTS_DIR, origin: { kind: 'plugin', plugin: WORK_PLUGIN_ID } };
}
