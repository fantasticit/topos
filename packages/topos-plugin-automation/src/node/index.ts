/**
 * `@topos/plugin-automation` 的 **Node** 入口。
 *
 * 存储、调度循环、时区读取、心跳读数与模型可用的那四件工具都在这一半——它们要文件
 * 系统或宿主环境，**进不了 webview**。两个组合根（`@topos/cli` 与 `@topos/host`）
 * 各装一次。
 *
 * 与 `../index.ts` 的分界见 `design.md` §3：那一半是形状与判定，这一半是与环境打交道
 * 的部分。分界由 `.eslintrc.cjs` 的三条 `no-restricted-imports` 守着，不是靠自觉。
 */
export {
  createAutomationStore,
  type AutomationRawTask,
  type AutomationStore,
  type AutomationStoreOptions,
  type AutomationMutationCoordinator,
  type AutomationTaskFailure,
  type AutomationTaskScan,
} from './store.js';
export {
  automationDiagnosticsDirOf,
  automationLocksDirOf,
  automationRunsDirOf,
  automationSchedulerProgressPathOf,
  automationTaskDirOf,
  type AutomationLayout,
  automationTaskKey,
  automationTasksPrefix,
} from './user-data.js';
export { createFileAutomationMutationCoordinator } from './task-mutation-coordinator.js';
export {
  AUTOMATION_HEALTH_REASONS,
  automationHealthDetail,
  automationHealthVerdictOf,
  automationSchedulerStatusOf,
  type AutomationHealthReason,
  type AutomationHealthVerdict,
} from './health.js';
export {
  AUTOMATION_CONFIG_KEY,
  AUTOMATION_TOOL_NAMES,
  automationToolExtension,
  createAutomationTools,
  type AutomationToolExtensionOptions,
  type AutomationToolsOptions,
} from './tools/index.js';
export {
  AUTOMATION_PROMPTS_DIR,
  AUTOMATION_PROMPT_FLAG,
  AUTOMATION_PROMPT_ORDER,
  automationPromptDir,
} from './prompts.js';
export {
  SCHEDULER_SILENT,
  automationSchedulerProbeFrom,
  automationStoreFor,
  automationTimeZone,
  captureAutomationDowntime,
  resolveSchedulerStatus,
  type AutomationDowntime,
  type AutomationDowntimeProbe,
  type AutomationSchedulerProbe,
  type AutomationSchedulerProbeOptions,
  type AutomationSchedulerState,
  type AutomationSchedulerStatus,
} from './wiring.js';
export {
  AUTOMATION_SCHEDULE_TICK_MS,
  DEFAULT_QUIESCE_TIMEOUT_MS,
  startScheduleLoop,
  type ScheduleDispatch,
  type ScheduleLoopController,
  type ScheduleLoopOptions,
  type ScheduleLoopStore,
  type ScheduleTimerSeam,
} from './loop.js';
export {
  evaluateSchedulerProgress,
  parseSchedulerProgress,
  readSchedulerProgress,
  schedulerProgressPath,
  serializeSchedulerProgress,
  startSchedulerProgress,
  type SchedulerProgressController,
  type SchedulerProgressLifecycle,
  type SchedulerProgressOptions,
  type SchedulerProgressRecord,
  type SchedulerProgressReading,
  type SchedulerProgressState,
} from './scheduler-progress.js';
