/**
 * 按 `assignee.kind` 分派执行体。
 *
 * 今天真的会跑起来的只有 `self`（agent 自己）。`job` 的执行机器（`work/job.ts`）写完了、
 * 测了、导出了，**全仓零生产调用者**；`member` 连一条生产路径都没有。于是一条指派给
 * 成员或后台作业的项被推进到 `in_progress` 之后，**安静地永远停在那儿**，没有任何一处
 * 报错——这正是 CLAUDE.md 说的「Wire 未完成」，也是 `orphanJobsOf` 那条先例的同一形状。
 *
 * 四条本模块自己裁决的规矩，改之前先读：
 *
 *  1. **判定与副作用分开**（与 `reclaim.ts` 第 1 条、`cancel-on-cascade.ts` 同一条纪律）。
 *     `decideWorkDispatch` 是纯函数：吃一个执行者 + 一份已登记的种类清单，吐一个判定，
 *     同参两次结论逐字相同，**一个执行体都不会被碰**。真的起进程 / 起运行是执行体自己的
 *     事，发起那一下留在 `dispatch`。
 *
 *  2. **查不到执行体不许静默跳过。** 分支写法的自然形态是 `default: break`，而那正是
 *     今天的现状。这里用两道闸把它焊死：
 *       - `classify` 是一个**没有 `default` 的穷举 switch**，返回类型不含 `undefined`。
 *         `WorkAssignee` 将来加第六种时，这个文件**编译不过**，而不是多一条静默漏网的项；
 *       - 运行期查不到执行体（或执行体起不来）时产出一条结局并经 `onStalled` 报出去。
 *         该出口**必填、无缺省**：给了缺省就等于允许"装配时忘了它"，而忘掉的后果恰恰
 *         是无声的——这正是本模块要根治的那个病。
 *
 *  3. **「本来就没有执行体」与「注册漏了」是两件事。** `self` 是 agent 自己在自己的循环里
 *     推进它，`user` 是在等一个人——两者都不该有执行体，那是正常形态，不是事故。它们走
 *     `no-executor`，**不进 `onStalled`**。把两者合成一条（比如都返回"没跑"），装配点就
 *     再也分不清"这项本来就不用起"和"这项漏了执行体"，于是只能把两者一起忽略——
 *     那就退回到了今天的 bug。
 *
 *  4. **「什么时候问」留给调用方。** 触发时机是"这一项进入 `in_progress`"，但本模块
 *     **不订阅存储、不读状态**：谁在什么时候把一次状态变更翻译成一次派发，是装配点的事。
 *     在这里补一句 `status === 'in_progress'` 的判断，等于把时机的裁量权抢过来一半，
 *     而另一半（重启后补派发、重开后再派发）仍然在调用方手里——两处各持一半的规则
 *     必然分叉。本模块只回答"问一次得到什么"。
 */
import type { AgentConfig, RunContext } from '@topos/core';
import type { PluginExtensionSlotAccess, PluginSlotLease } from '@topos/plugin-node-api';

import type { WorkAssignee, WorkId, WorkItem } from './types.js';

export const WORK_EXECUTOR_SLOT = '@topos/plugin-work.executors';

export type WorkAssigneeKind = WorkAssignee['kind'];

/**
 * **有执行体形态**的内置执行者种类。
 *
 * `self` / `user` 不在其中，而这不是"清单里漏了它俩"——是它们本来就没有执行体（第 3 条）。
 * 把这条差别做成两个常量而不是"表里查不到就算了"，是为了让它在**类型上**就分得开。
 */
export const DISPATCHABLE_ASSIGNEE_KINDS = ['job', 'extension'] as const;
export type DispatchableAssigneeKind = (typeof DISPATCHABLE_ASSIGNEE_KINDS)[number];

/**
 * **没有执行体是正常形态**的那些：`self`（agent 自己的循环在推它）与 `user`（在等一个人）。
 *
 * **推导出来而不是再列一份**：手写第二份清单的话，两份迟早分叉，而分叉的形态恰恰是
 * "某一种执行者两边都不在"——它于是既不派发也不报警，一字不差地退回今天这个 bug。
 * `'extension'` 要显式排除：它是**开放**那一支，按定义必须有执行体（`topos-pluggable-core` D5）。
 */
export type SelfDrivenAssigneeKind = Exclude<WorkAssigneeKind, DispatchableAssigneeKind>;

/**
 * **派发键**：内置执行者取 `kind`，能力块自带的执行者取信封里的 `extKind`。
 *
 * 执行体注册表的键因此是 `string` 而不是那个封闭联合——这正是 D5 要开放的东西。
 * 少了这个函数，能力块就只能去改 `WorkAssignee` 的联合，也就等于改 core。
 */
export function dispatchKeyOf(assignee: WorkAssignee): string {
  return assignee.kind === 'extension' ? assignee.extKind : assignee.kind;
}

/**
 * 穷举：每一种执行者要么有执行体形态，要么本来就没有。
 *
 * **不写 `default`**（第 2 条）：`WorkAssignee` 加第七种时这里编译不过，
 * 而不是多一条悄悄落到 `default` 里的项。
 */
function classify(kind: WorkAssigneeKind): 'dispatchable' | 'self-driven' {
  switch (kind) {
    // `extension` 与 `job` 同列：能力块自带的执行者**按定义就有执行体**，
    // 查不到执行体是"漏注册"（事故），不是"本来就没有"（正常形态）。
    case 'job':
    case 'extension':
      return 'dispatchable';
    case 'self':
    case 'user':
      return 'self-driven';
  }
}

/**
 * 判定的**唯一原语**：判定与派发两条路都只经这一个函数问"这种执行者有没有执行体形态"。
 * 各自再写一遍的话，两份判据迟早分叉，而分叉之后没有任何用例会变红。
 */
export function isDispatchableAssignee(assignee: WorkAssignee): boolean {
  return classify(assignee.kind) === 'dispatchable';
}

/** 按种类问同一个问题。内置那三种之外的种类（含 `extension`）走 `isDispatchableAssignee`。 */
export function isDispatchableAssigneeKind(
  kind: WorkAssigneeKind,
): kind is DispatchableAssigneeKind {
  return classify(kind) === 'dispatchable';
}

/**
 * 纯判定的结论：这一项该由谁跑。**不含 `workId`**——那是发起那一侧的事。
 *
 * 有执行体那两支的 `assignee` 是**派发键**（`string`）而不是那个封闭联合：
 * 能力块自带的执行者按 `extKind` 落在同一个键空间里（D5）。
 */
export type WorkDispatchDecision =
  | { readonly kind: 'dispatch'; readonly assignee: string }
  | { readonly kind: 'no-executor'; readonly assignee: SelfDrivenAssigneeKind }
  | { readonly kind: 'unregistered'; readonly assignee: string };

/**
 * 这一项该由谁跑：**纯函数**，不碰注册表实例、不起任何东西（第 1 条）。
 *
 * `registered` 是"已登记的种类"，不是执行体本身——判定不需要知道执行体长什么样，
 * 让它拿到执行体只会诱使某一天在这里"顺手调一下"。
 */
export function decideWorkDispatch(
  assignee: WorkAssignee,
  registered: readonly string[],
): WorkDispatchDecision {
  if (!isDispatchableAssignee(assignee)) {
    return { kind: 'no-executor', assignee: assignee.kind as SelfDrivenAssigneeKind };
  }
  const key = dispatchKeyOf(assignee);
  return registered.includes(key)
    ? { kind: 'dispatch', assignee: key }
    : { kind: 'unregistered', assignee: key };
}

/** 一次派发的结局。四支与四种真实处境一一对应，**不合并**（第 3 条）。 */
export type WorkDispatchOutcome =
  | { readonly kind: 'started'; readonly workId: WorkId; readonly assignee: string }
  | {
      readonly kind: 'no-executor';
      readonly workId: WorkId;
      readonly assignee: SelfDrivenAssigneeKind;
    }
  | {
      readonly kind: 'unregistered';
      readonly workId: WorkId;
      readonly assignee: string;
      readonly message: string;
      readonly item: WorkItem;
    }
  | {
      readonly kind: 'start-failed';
      readonly workId: WorkId;
      readonly assignee: string;
      readonly message: string;
      readonly item: WorkItem;
      /** 缺失或抛错都表示无法证明执行已经停止，回滚必须保守跳过。 */
      readonly probeRunning?: (() => boolean) | undefined;
    };

/**
 * 「这一项进了进行中，却没有任何东西在跑它」。
 *
 * 两支合成一个类型是因为**后果逐字相同**：一条停在进行中、不会自己收尾的项。成因不同
 * （表里没有 vs 起的时候炸了）所以分成两个 `kind`，调用方据它分流——一个是装配漏了，
 * 另一个是执行体本身出了事。
 */
export type StalledWorkDispatch = Extract<
  WorkDispatchOutcome,
  { kind: 'unregistered' | 'start-failed' }
>;

/**
 * 一种执行者的执行体：**把这一项真的跑起来**，以及**把它掐掉**。
 *
 * `start` 返回的 promise 只表示"**起没起来**"，不表示"跑没跑完"。给一个"跑完才 resolve"
 * 的 promise 会把 `dispatch` 变成同步等待，而后台作业与成员运行的全部意义就是不必等——
 * `JobManager.start` 正是这么设计的（它 `void` 掉内部那条异步链，立刻返回把手）。
 * 结局怎么写回工作项由执行体自己负责（作业走 `JobOutcome`），本模块不认识存储。
 *
 * ## `cancel` 为什么与 `start` 配对，而不是另开一个装饰器
 *
 * 此前它是 `work/cancel-on-cascade.ts`：一个**只认 `job`** 的装饰器，握着一个
 * `JobManager`，全仓零生产调用者。D5 之后 `job` 是唯一还留在本包的可派发执行者，
 * 那份装饰器于是从"少接了一条线"变成"形状本身就错了"——成员与子代理被级联收尾时，
 * 它一个字都做不了，而症状恰恰是同一句话：**账上写着取消了、CPU 还在烧**。
 *
 * 正确形状是让"掐"和"起"出自同一处登记：谁起的，谁负责掐。于是三种执行者一视同仁，
 * 而"某一种漏了 `cancel`"是一个看得见的可选字段，不是一个查不出来的缺席。
 *
 * `cancel` **可缺省**：一个纯记账的执行体没有可掐的东西，那是正常形态不是遗漏。
 */
export interface WorkExecutor {
  start(item: WorkItem): void | Promise<void>;
  /** 启动抛错后仍有执行活动时返回真，阻止通用回滚覆盖仍在运行的执行者。 */
  isRunning?(item: WorkItem): boolean;
  /** 这一项被显式取消或级联收尾时，把它在跑的东西掐掉。 */
  cancel?(item: WorkItem, reason: string): void | Promise<void>;
}

export interface WorkExecutorRegistryOptions {
  /** 停摆的去处。**必填、无缺省**，理由见文件头第 2 条。 */
  readonly onStalled: (stalled: StalledWorkDispatch) => void;
  /**
   * 掐不掉的去处。**不给即静默吞掉**——不推荐：一次没掐掉的进程会一直烧下去，
   * 而没有出口的话没人会知道。与 `onStalled` 分开是因为两者说的不是一件事：
   * 那条是"没人跑它"，这条是"它还在跑，而账上写着已经取消了"。
   */
  readonly onCancelFailed?: ((workId: WorkId, error: unknown) => void) | undefined;
  /** 建表时就登记好的那些。与逐个 `register` 等价，同样拒重复。键是**派发键**。 */
  readonly executors?: Readonly<Record<string, WorkExecutor | undefined>> | undefined;
}

export interface WorkExecutorRegistry {
  /**
   * 登记一种执行者的执行体。**同一种重复登记会被拒**——两个执行体抢同一条项，
   * 结局是两个进程争着写同一条记录（与 `JobManager.start` 拒重复启动同一条理由）。
   */
  register(key: string, executor: WorkExecutor): void;
  /** 已登记的派发键。**登记顺序**，不排序——它只用于判定与展示，顺序无语义。 */
  registered(): readonly string[];
  /** 判定：这一项该由谁跑。**纯查询**，一个执行体都不会被碰。 */
  decide(item: WorkItem): WorkDispatchDecision;
  /** 派发一次。**由调用方在"这一项进入 `in_progress`"时调**（第 4 条）。 */
  dispatch(item: WorkItem): Promise<WorkDispatchOutcome>;
  /**
   * 掐掉一次。**由调用方在运行中项目被显式取消或级联收尾时调**——与 `dispatch`
   * 对称，时机同样留给调用方（第 4 条）。
   *
   * **掐不掉不抛**：调用方多半正在一批被级联的项上循环，抛出去会让剩下的项一个都掐不掉。
   * 失败经 `onStalled` 之外的 `onCancelFailed` 报出去——那是另一件事（一条没掐掉的进程
   * 会一直烧下去），与"没人跑它"不该合成同一个出口。
   */
  cancel(item: WorkItem, reason: string): Promise<void>;
}

/** 槽作用域只暴露查询与执行；执行体必须连同 disposer 由 provider 创建。 */
export type WorkExecutorAccess = Omit<WorkExecutorRegistry, 'register'>;

export interface WorkExecutorProviderContext {
  readonly run: RunContext;
  readonly config: Partial<AgentConfig>;
}

export interface WorkExecutorProviderHandle {
  readonly executors: Readonly<Record<string, WorkExecutor | undefined>>;
  /** Agent 完成装配后回填最终配置与实际工具表；只用于确实依赖装配结果的执行体。 */
  ready?(
    agent: { readonly tools: readonly import('@topos/core').Tool[] },
    config: AgentConfig,
  ): void;
  /** 撤销这一轮创建的全部执行体。关闭后旧引用已经 fail-closed。 */
  dispose(): void | Promise<void>;
}

/** 消费插件按运行创建带所有权的执行体句柄；静态槽值不得捕获上一轮的 RunContext。 */
export interface WorkExecutorProvider {
  create(context: WorkExecutorProviderContext): WorkExecutorProviderHandle;
}

function executorProviderOf(value: unknown, pluginId: string): WorkExecutorProvider {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { readonly create?: unknown }).create !== 'function'
  ) {
    throw new TypeError(`插件 ${pluginId} 向工作项执行槽注册了无效提供方。`);
  }
  return value as WorkExecutorProvider;
}

function providerHandleOf(value: unknown, pluginId: string): WorkExecutorProviderHandle {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { readonly executors?: unknown }).executors !== 'object' ||
    (value as { readonly executors?: unknown }).executors === null ||
    Array.isArray((value as { readonly executors?: unknown }).executors) ||
    typeof (value as { readonly dispose?: unknown }).dispose !== 'function'
  ) {
    throw new TypeError(`插件 ${pluginId} 创建了无效的工作项执行体句柄。`);
  }
  return value as WorkExecutorProviderHandle;
}

function executorOf(value: unknown, pluginId: string, key: string): WorkExecutor {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { readonly start?: unknown }).start !== 'function' ||
    ('isRunning' in value &&
      (value as { readonly isRunning?: unknown }).isRunning !== undefined &&
      typeof (value as { readonly isRunning?: unknown }).isRunning !== 'function')
  ) {
    throw new TypeError(`插件 ${pluginId} 为派发键 ${key} 创建了无效执行体。`);
  }
  return value as WorkExecutor;
}

export interface WorkExecutorSlotOptions
  extends WorkExecutorRegistryOptions, WorkExecutorProviderContext {
  readonly onDisposeFailed?: ((pluginId: string, error: unknown) => void) | undefined;
}

export class WorkExecutorScopeExpiredError extends Error {
  readonly code = 'WORK_EXECUTOR_SCOPE_EXPIRED';

  constructor(readonly epoch: number) {
    super(`工作项执行体作用域已关闭（epoch ${epoch}）。`);
    this.name = 'WorkExecutorScopeExpiredError';
  }
}

export interface WorkExecutorScope {
  readonly registry: WorkExecutorAccess;
  readonly epoch: number;
  readonly closed: boolean;
  ready(
    agent: { readonly tools: readonly import('@topos/core').Tool[] },
    config: AgentConfig,
  ): void;
  close(): Promise<void>;
}

interface OwnedProviderHandle {
  readonly pluginId: string;
  readonly handle: WorkExecutorProviderHandle;
  readonly lease: PluginSlotLease;
}

async function disposeProviderHandles(
  handles: readonly OwnedProviderHandle[],
  onFailed: WorkExecutorSlotOptions['onDisposeFailed'],
): Promise<void> {
  const errors: unknown[] = [];
  for (const owned of [...handles].reverse()) {
    try {
      await owned.handle.dispose();
    } catch (error) {
      errors.push(error);
      try {
        onFailed?.(owned.pluginId, error);
      } catch {
        // 诊断出口不得中断其余 handle/release，也不得覆盖真正的 disposer 错误。
      }
    } finally {
      try {
        owned.lease.release();
      } catch (releaseError) {
        errors.push(releaseError);
      }
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `工作项执行体释放失败：${String(errors.length)} 项。`);
  }
}

/** 从 owner slot 构造本轮执行体作用域；重复键、关闭后调用都 fail-closed。 */
export async function createWorkExecutorScopeFromSlots(
  slots: PluginExtensionSlotAccess,
  options: WorkExecutorSlotOptions,
): Promise<WorkExecutorScope> {
  const base = createWorkExecutorRegistry(options);
  const handles: OwnedProviderHandle[] = [];
  let epoch = 0;
  let closed = false;
  const assertActive = (): void => {
    if (closed) {
      throw new WorkExecutorScopeExpiredError(epoch);
    }
  };
  try {
    for (const consumer of slots.consumers(WORK_EXECUTOR_SLOT)) {
      const provider = executorProviderOf(consumer.value(), consumer.owner.id);
      const handle = providerHandleOf(
        provider.create({ run: options.run, config: options.config }),
        consumer.owner.id,
      );
      handles.push({ pluginId: consumer.owner.id, handle, lease: consumer });
      for (const [key, executor] of Object.entries(handle.executors)) {
        if (executor !== undefined) {
          base.register(key, executorOf(executor, consumer.owner.id, key));
        }
      }
    }
  } catch (error) {
    closed = true;
    epoch += 1;
    try {
      await disposeProviderHandles(handles, options.onDisposeFailed);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        '工作项执行体作用域创建失败，且回滚期间发生错误。',
        { cause: error },
      );
    }
    throw error;
  }
  const registry: WorkExecutorAccess = Object.freeze({
    registered(): readonly string[] {
      assertActive();
      return base.registered();
    },
    decide(item: WorkItem): WorkDispatchDecision {
      assertActive();
      return base.decide(item);
    },
    async dispatch(item: WorkItem): Promise<WorkDispatchOutcome> {
      assertActive();
      return await base.dispatch(item);
    },
    async cancel(item: WorkItem, reason: string): Promise<void> {
      assertActive();
      await base.cancel(item, reason);
    },
  });
  let closing: Promise<void> | undefined;
  return Object.freeze({
    registry,
    get epoch(): number {
      return epoch;
    },
    get closed(): boolean {
      return closed;
    },
    ready(
      agent: { readonly tools: readonly import('@topos/core').Tool[] },
      config: AgentConfig,
    ): void {
      assertActive();
      for (const owned of handles) {
        owned.handle.ready?.(agent, config);
      }
    },
    close(): Promise<void> {
      closing ??= (() => {
        closed = true;
        epoch += 1;
        return disposeProviderHandles(handles, options.onDisposeFailed);
      })();
      return closing;
    },
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createWorkExecutorRegistry(
  options: WorkExecutorRegistryOptions,
): WorkExecutorRegistry {
  const executors = new Map<string, WorkExecutor>();

  const register = (key: string, executor: WorkExecutor): void => {
    if (executors.has(key)) {
      throw new TypeError(
        `执行者 ${key} 已经登记过执行体了；两个执行体抢同一条工作项的结局是竞态。`,
      );
    }
    executors.set(key, executor);
  };

  for (const [key, executor] of Object.entries(options.executors ?? {})) {
    if (executor !== undefined) {
      register(key, executor);
    }
  }

  /** 报出去**并**交回同一份结局：两边内容相同，调用方用哪一头都行（与 `reclaim.ts` 同规矩）。 */
  const stall = (stalled: StalledWorkDispatch): StalledWorkDispatch => {
    options.onStalled(stalled);
    return stalled;
  };

  return Object.freeze({
    register,

    registered: (): readonly string[] => [...executors.keys()],

    decide: (item: WorkItem): WorkDispatchDecision =>
      decideWorkDispatch(item.assignee, [...executors.keys()]),

    async dispatch(item: WorkItem): Promise<WorkDispatchOutcome> {
      const workId = item.id;
      // 判定与 `decide` 共用 `isDispatchableAssignee` 与同一张表，
      // 因而两者的结论恒等——两处各写一遍判据的话，分叉不会有任何东西变红。
      if (!isDispatchableAssignee(item.assignee)) {
        return {
          kind: 'no-executor',
          workId,
          assignee: item.assignee.kind as SelfDrivenAssigneeKind,
        };
      }
      const key = dispatchKeyOf(item.assignee);
      const executor = executors.get(key);
      if (executor === undefined) {
        return stall({
          kind: 'unregistered',
          workId,
          assignee: key,
          message: '没有登记可用的执行体',
          item,
        });
      }
      try {
        await executor.start(item);
      } catch (error) {
        // 起不来**不往上抛**：调用方多半正在一批项上循环，抛出去会让剩下的项
        // 一条都推不动（与 `reclaim.ts` 第 5 条「一次拒绝不连坐」同一条）。
        return stall({
          kind: 'start-failed',
          workId,
          assignee: key,
          message: messageOf(error),
          item,
          ...(executor.isRunning === undefined
            ? {}
            : { probeRunning: () => executor.isRunning?.(item) ?? true }),
        });
      }
      return { kind: 'started', workId, assignee: key };
    },

    async cancel(item: WorkItem, reason: string): Promise<void> {
      const executor = executors.get(dispatchKeyOf(item.assignee));
      /*
       * **查不到执行体不报警**：级联收尾会扫一整棵子树，里面绝大多数是 `self` 项。
       * 把"这一项本来就没有执行体"报成事故，会让每一次级联取消刷出一堆假警报，
       * 而真正那条（掐不掉）就淹没在里面了。派发那一侧的判据不同：那一刻这一项刚被
       * **推进到进行中**，没人跑它就是事故。
       */
      try {
        await executor?.cancel?.(item, reason);
      } catch (error) {
        options.onCancelFailed?.(item.id, error);
      }
    },
  });
}
