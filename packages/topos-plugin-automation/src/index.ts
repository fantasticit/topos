/**
 * `@topos/plugin-automation` 的**浏览器安全**入口。
 *
 * 这一半是形状与判定：任务长什么样、下一次什么时候触发、一份任意 JSON 合不合法、
 * 应用没运行的那段里错过了几次。它**不碰文件系统、不碰时钟以外的环境**，因此
 * 跑在 webview 里的 `@topos/app` 引得动——那正是它与 `./node` 分开的全部理由
 * （`design.md` §3）。
 *
 * 护栏是机检不是约定：本目录禁 `node:` 内置、对 `@topos/core` 根入口只许
 * `import type`、需要值时只许引 `@topos/core/protocol`（见 `.eslintrc.cjs`）。
 * 约定守不住的原因很具体——Vite 会把 `node:fs` externalize，一路编译通过，
 * 等到运行时才炸在用户屏幕上。
 */
export {
  AUTOMATION_ERROR_CODES,
  AutomationError,
  isAutomationError,
  type AutomationErrorCode,
} from './errors.js';
export {
  AUTOMATION_APPROVED_MODES,
  AUTOMATION_PLUGIN_ID,
  AUTOMATION_PLUGIN_OWNER,
  AUTOMATION_CALENDAR_UNITS,
  AUTOMATION_INTERVAL_UNITS,
  AUTOMATION_RUN_STATUSES,
  AUTOMATION_TASK_SUFFIX,
  AUTOMATION_TRIGGER_KINDS,
  DEFAULT_AUTOMATION_GRACE_SECONDS,
  MAX_AUTOMATION_GRACE_SECONDS,
  automationRunsDirSegments,
  automationTaskDirSegments,
  automationTaskKey,
  automationTasksPrefix,
  isSafeAutomationId,
  type AutomationApprovedMode,
  type AutomationEffectiveRange,
  type AutomationRunInput,
  type AutomationRunRecord,
  type AutomationRunStatus,
  type AutomationTask,
  type AutomationTrigger,
  type SummonRef,
} from './types.js';
export { AUTOMATION_LIFECYCLE_SCOPE } from './lifecycle-notice.js';
export {
  MAX_MISSED_WINDOWS,
  evaluateSchedule,
  idempotencyKeyOf,
  resolveLocalDateTime,
  windowStartOfKey,
  type CalendarCadence,
  type CalendarTrigger,
  type EffectiveRange,
  type IntervalTrigger,
  type LocalDate,
  type LocalResolution,
  type LocalResolutionKind,
  type LocalTimeOfDay,
  type OnceTrigger,
  type ScheduleCursor,
  type ScheduleDecision,
  type ScheduleTrigger,
  type ScheduleWindow,
  type ScheduledTask,
  type WallClockReading,
  type WallClockSeam,
  type Weekday,
} from './schedule.js';
export { deriveMissedRuns, type AutomationMissedRuns, type MissedRunsInput } from './missed.js';
export {
  assertId,
  corruptRun,
  corruptTask,
  documentOf,
  invalidTask,
  /**
   * **组合根判"这个用户名存得下定时任务吗"的唯一入口。**
   *
   * 与存储层的 `assertUserId` 是同一把尺子（前者就是后者的谓词形态）。分成两把量过
   * 一次，代价是中文用户名在命令行那一路上工具与提示词**一起静默消失**。
   */
  isUsableAutomationUserId,
  parseRun,
  parseTask,
  readLocalDate,
  readStatus,
  readText,
  readTimeOfDay,
  readTimeZone,
  taskFrom,
  taskIdOf,
  type Fail,
  type ParseContext,
} from './task-doc.js';
