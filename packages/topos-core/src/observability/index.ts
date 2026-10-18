/**
 * 从会话日志重建事实：**纯折叠，零 IO，零部署知识**。
 *
 * 这一半回答「日志里发生过什么」。「这台机器行不行、下一步该干什么」是另一半，
 * 住在 `@topos/doctor`——切分按的是**事实与判断**，不是「统计 / 诊断」
 * （`topos-observability` design D6）。
 */
export { dayKeyOf, longestStreakOf, streakEndingOn } from './calendar.js';
export { emptyStats, foldStats, mergeStats, rankOf, totalOf } from './stats.js';
export { inspectRun } from './inspect.js';
export { toolTableAt } from './tool-table.js';
export { metricStatsKeyOf } from './metrics.js';
export {
  foldSessionReplay,
  isReplayProjectionConflictError,
  ReplayProjectionConflictError,
  type EventReplayEntryProjector,
  type ExtensionReplayPayloadProjector,
} from './replay.js';
export type {
  ChildAttribution,
  ChildRunUsage,
  ChildSessionLog,
  CountMap,
  DayKey,
  FailureStats,
  FoldStatsOptions,
  InspectRunInput,
  MessageStats,
  MetricStats,
  ModelStat,
  RankEntry,
  ReplayEntry,
  ReplayEntryContent,
  ReplayEntryKind,
  ReplayToolCall,
  RunDetail,
  RunInspectIssue,
  RunInspectWarning,
  RunToolCall,
  SessionRecords,
  SessionReplay,
  SessionReplayRun,
  SessionStats,
  TokenStats,
  TokenTotals,
} from './types.js';
export { CHILD_ATTRIBUTIONS, REPLAY_ENTRY_KINDS, RUN_INSPECT_ISSUES } from './types.js';
