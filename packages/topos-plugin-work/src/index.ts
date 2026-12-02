/**
 * `@topos/plugin-work` —— 工作项：**一棵树，不是三套机制**。
 *
 * 它此前是 `@topos/core` 的 `src/work/` + `src/tools/work-tools.ts` +
 * `src/composition/work-publish.ts` + `src/composition/work-dispatch.ts` +
 * `prompts/24-work.md` + `prompts/26-approval.md`，一共六处。外置之后 core 那边留下的
 * 只有**词汇表**；硬切 C4（design §23.3）之后连词汇表也收回本包：线上形状与增量
 * 语义住在浏览器安全的 `./wire` 子入口，事件走插件命名空间 `plugin.<pluginKey>.*`，
 * 注入事件改为内联封存模型投影的扩展事件。
 *
 * **一条实现、一条投影规则、一个装配字段都没留下**：`ToolSuiteConfig.work` /
 * `workExecutors`、`ToolSuite.workStore`、`Agent.workStore`、`prompt-flags.ts` 里那两行、
 * `composition/interceptors.ts` 里那个 `attach`、`BUILTIN_AGENT_EXTENSIONS` 里那一条，
 * 全都跟着走了。
 *
 * ## 各模块守什么
 *
 *  - `types.ts`：形状与词汇表（唯一的共享契约）；
 *  - `tree.ts`：不变量与状态机，**纯函数**，不碰 I/O；
 *  - `store.ts`：两条流的持久化，不认识不变量（校验由注入的函数做）；
 *  - `view.ts`：裁剪与注入，不认识存储；
 *  - `job.ts`：后台作业的生命周期，经 `subprocess` 接缝；
 *  - `executors.ts` / `settle.ts` / `reclaim.ts`：派发、写回结局、重启后收孤儿；
 *  - `publish.ts` / `dispatch.ts`：包在 `WorkStore` 外面的两层（发帧、派活 + 掐活）；
 *  - `tools.ts`：模型工具面四件套；
 *  - `runtime.ts`：接进一次运行的那几样（配置口袋、存储的唯一实例、拦截器、起跑前回收）。
 *
 * ## 引公开 API 不等于装上插件
 *
 * 行为只由 `./plugin` 的标准目录入口注册；普通类型、算法或常量消费者引本入口时，
 * 不得改写进程级投影表或拦截器表。否则平台包只要复用一个工作项类型，就会在运行时
 * 偷偷装上整块能力，目录开关与卸载语义都变成假的。
 */
export {
  BLOCK_REASON_KINDS,
  TERMINAL_WORK_STATUSES,
  WAIVABLE_CONSTRAINTS,
  WORK_REJECTION_CODES,
  WORK_SCOPES,
  WORK_NAMESPACE,
  WORK_STATUSES,
  WorkError,
  type BlockReason,
  type BlockResolution,
  type ExtensionAssignee,
  type WaivableConstraint,
  type WorkApplyResult,
  type WorkAssignee,
  type WorkId,
  type WorkItem,
  type WorkOperation,
  type WorkOrigin,
  type WorkPerformer,
  type WorkRejectionCode,
  type WorkRejectionDetails,
  type WorkScope,
  type WorkStatus,
  type WorkStore,
  type WorkView,
  type WorkWaiver,
} from './types.js';

export {
  applyWorkOperation,
  applyWorkOperations,
  entryProblem,
  findBlockedBy,
  resumeBlocked,
} from './tree.js';

export {
  DEFAULT_WORK_STREAM_ID,
  WORK_RECORD_TYPE,
  createWorkMutationCoordinator,
  createWorkStore,
  type SessionStream,
  type WorkMutationCoordinator,
  type WorkStoreOptions,
} from './store.js';

export {
  buildWorkView,
  injectWorkView,
  type WorkInjectionPort,
  type WorkViewOptions,
} from './view.js';

export { isTerminalStatus } from './terminal.js';

export { WORK_DIRECTORY_NAME, workRootOf } from './path.js';

export { sameWorkAssignee } from './work-assignee.js';

export {
  DEFAULT_JOB_OUTPUT_LIMIT,
  createJobManager,
  type JobManager,
  type JobManagerOptions,
  type JobOutcome,
  type RunningJob,
} from './job.js';

/**
 * `assignee` → 执行体。**转出纯判定与注册表两样**：前者值得单独测（"这一项该由谁跑"
 * 是一句可以在没有任何执行体的情况下问清楚的话），后者是装配点要拿的东西。
 */
export {
  DISPATCHABLE_ASSIGNEE_KINDS,
  WORK_EXECUTOR_SLOT,
  createWorkExecutorRegistry,
  decideWorkDispatch,
  dispatchKeyOf,
  isDispatchableAssignee,
  isDispatchableAssigneeKind,
  type DispatchableAssigneeKind,
  type SelfDrivenAssigneeKind,
  type StalledWorkDispatch,
  type WorkAssigneeKind,
  type WorkDispatchDecision,
  type WorkDispatchOutcome,
  type WorkExecutor,
  type WorkExecutorAccess,
  type WorkExecutorRegistry,
  type WorkExecutorRegistryOptions,
} from './executors.js';

export type { WorkExecutorCoordination } from './executor-coordination.js';
export {
  createWorkExecutorScopeFromSlots,
  type WorkExecutorProvider,
  type WorkExecutorProviderContext,
  type WorkExecutorProviderHandle,
  type WorkExecutorScope,
  type WorkExecutorSlotOptions,
  WorkExecutorProviderLeaseExpiredError,
  WorkExecutorScopeExpiredError,
} from './executor-provider-scope.js';

export { rollbackStalledWorkDispatch, type StalledWorkRollback } from './stalled-dispatch.js';

/**
 * 执行体跑完之后**把结局写回工作项**——`executors.ts` 的另一半。
 *
 * 两样都转出去：纯映射（`jobSettlement` / `memberSettlement`，"这份结局该往树上写什么"
 * 是一句不碰存储就答得清的话），与写盘那一侧（装配点要拿的东西）。
 */
export {
  createWorkSettler,
  jobSettlement,
  memberSettlement,
  type MemberSettlementInput,
  type SettledWorkStatus,
  type WorkSettleOutcome,
  type WorkSettlement,
  type WorkSettlementRejection,
  type WorkSettler,
  type WorkSettlerOptions,
} from './settle.js';

export {
  ORPHAN_RECLAIM_MARKER,
  orphanReclaimReason,
  orphanWorkOf,
  planOrphanReclaim,
  reclaimOrphanWork,
  type OrphanReclaimOutcome,
  type OrphanReclaimStep,
  type ReclaimOrphanWorkOptions,
  type ReclaimFailure,
  type ReclaimedWork,
} from './reclaim.js';

/**
 * 盖章那一层。**转出来是给用例与另一个组合根用的**——产线上它由 `workStoreFor` 自己包，
 * 装配点一个字都不必写（少一处"忘了包"的机会）。
 */
export { claimingWorkStore, type ClaimingStoreOptions } from './claim.js';

export {
  WORK_TOOL_NAMES,
  createWorkTools,
  type WorkAssigneeContribution,
  type WorkOperationGate,
  type WorkToolName,
  type WorkToolsOptions,
} from './tools.js';

export { publishingWorkStore, workItemViewOf, type PublishingStoreOptions } from './publish.js';
export { dispatchingWorkStore, type DispatchingStoreOptions } from './dispatch.js';

export {
  WORK_INJECTED_EVENT,
  workInjectedEvent,
  workInjectedTextOf,
  type WorkInjectedEvent,
  type WorkInjectedPayload,
} from './events.js';

export {
  APPROVAL_PROMPT_FLAG,
  ORPHAN_RECLAIM_FAILED_CODE,
  WORK_CONFIG_KEY,
  WORK_CATALOG_PROMPT_FLAG,
  WORK_INJECT_FAILED_CODE,
  WORK_PROMPTS_DIR,
  WORK_PROMPT_FLAG,
  WorkGenerationSnapshotMismatchError,
  createWorkStoreFor,
  workConfigOf,
  workInjectionInterceptor,
  workPromptDir,
  workRunContribution,
  workStoreFor,
  workToolExtension,
  type WorkConfig,
  type WorkHostConfig,
} from './runtime.js';
export { workAgentExtension } from './agent-extension.js';

/**
 * 后台作业收场时转录里那条**扩展事件**（`topos-plugin-surface` D1 的 L0）。
 *
 * 它补的是「作业为什么失败」：退出码与输出在 `jobSettlement` 里被丢掉（对的，账本不该
 * 装 stdout），而剩下两样落在 `terminalReason` / `outputLocator` 这两个**不在线上视图里**
 * 的只写字段上。这条事件是那两样的第二个去处：给人看的那一份。
 */
export {
  JOB_SETTLED_DISPLAY_EVENT,
  JOB_SETTLED_DISPLAY_TYPE,
  jobSettledDisplayEvent,
  jobSettledDisplayOf,
} from './display.js';

/** 线上契约（浏览器安全的同一份，`@topos/plugin-work/wire` 是它的窄入口）。 */
export * from './wire/index.js';
