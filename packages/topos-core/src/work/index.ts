/**
 * 工作项（P5 `topos-work-tree`）：**一棵树，不是三套机制**。
 *
 * 四个模块各守一件事，互不认识：
 *
 *  - `types.ts`：形状与词汇表（唯一的共享契约）；
 *  - `tree.ts`：不变量与状态机，**纯函数**，不碰 I/O；
 *  - `store.ts`：两条流的持久化，不认识不变量（校验由注入的函数做）；
 *  - `view.ts`：裁剪与注入，不认识存储；
 *  - `job.ts`：后台作业的生命周期，经 `subprocess` 接缝。
 *
 * 这条切法让每一件都能被单独测透，也让"换掉其中一件"是真的换得掉——
 * 比如把持久化换成远程服务，其余三个模块一行都不用改。
 */
export {
  BLOCK_REASON_KINDS,
  TERMINAL_WORK_STATUSES,
  WORK_REJECTION_CODES,
  WORK_SCOPES,
  WORK_STATUSES,
  WorkError,
  type BlockReason,
  type BlockResolution,
  type WorkApplyResult,
  type WorkAssignee,
  type WorkId,
  type WorkItem,
  type WorkOperation,
  type WorkOrigin,
  type WorkRejectionCode,
  type WorkRejectionDetails,
  type WorkScope,
  type WorkStatus,
  type WorkStore,
  type WorkView,
} from './types.js';

export { applyWorkOperation, applyWorkOperations, findBlockedBy, resumeBlocked } from './tree.js';

export {
  DEFAULT_WORK_STREAM_ID,
  WORK_RECORD_TYPE,
  createWorkStore,
  type SessionStream,
  type WorkStoreOptions,
} from './store.js';

export {
  buildWorkView,
  injectWorkView,
  type WorkInjectionPort,
  type WorkViewOptions,
} from './view.js';

export {
  DEFAULT_JOB_OUTPUT_LIMIT,
  createJobManager,
  orphanJobsOf,
  type JobManager,
  type JobManagerOptions,
  type JobOutcome,
  type RunningJob,
} from './job.js';

export {
  ORPHAN_RECLAIM_MARKER,
  orphanReclaimReason,
  planOrphanReclaim,
  reclaimOrphanJobs,
  type OrphanReclaimOutcome,
  type OrphanReclaimStep,
  type ReclaimOrphanJobsOptions,
  type ReclaimFailure,
  type ReclaimedJob,
} from './reclaim.js';
