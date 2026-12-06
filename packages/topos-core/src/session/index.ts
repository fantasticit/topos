/**
 * `src/session/` —— 会话日志与模型历史投影。
 *
 * 会话日志是**唯一的真相来源**（design §7）：模型可见即已记录。三块拼在一起：
 *
 * - `log.ts`：只追加的事实流，落盘经 `EventStore` 接缝；会话 id 与存储 `StreamId` 的
 *   映射在这一层建立（存储不认识"会话"）。
 * - `derive.ts`：把日志投影成模型历史。上下文注入、压缩、fork、重放共用这一个函数。
 * - `invariant.ts` + `request.ts`：「模型可见即已记录」的运行时关卡。
 *
 * **`provenance.ts` 刻意不在此转出**：它持有出身戳的符号与身份登记表，
 * 拿到就能伪造"来自日志"的消息。它是防伪机制的私有部分，不是公开 API。
 */
export type {
  ApprovalRequestedEvent,
  ApprovalResolvedEvent,
  AssistantMessageEvent,
  BlobBlock,
  BookkeepingEvent,
  ExtensionEvent,
  ExtensionMetric,
  InvariantMode,
  InvariantReport,
  InvariantViolation,
  InvariantViolationCode,
  MessageAttachment,
  MessageOrigin,
  ModelContentBlock,
  ModelMessage,
  ModelRequest,
  ModelRole,
  ModelVisibleEvent,
  ModelVisibleEventType,
  SessionEvent,
  SessionEventType,
  SessionForkedEvent,
  SessionId,
  SessionNoticeEvent,
  RunModelEvent,
  RunToolDefinition,
  RunToolsEvent,
  SessionStartedEvent,
  SystemPromptEvent,
  TextBlock,
  ToolCallRecord,
  ToolResultBlock,
  ToolResultEvent,
  ToolUseBlock,
  UserMessageEvent,
  UserMessageDelivery,
} from './types.js';
export {
  INVARIANT_MODES,
  INVARIANT_VIOLATION_CODES,
  MODEL_ROLES,
  MODEL_VISIBLE_EVENT_TYPES,
  isModelVisible,
} from './types.js';

/*
 * 模型可见事件的注册表（`topos-pluggable-core` D1/D2/D3）。
 * **`Projection` 转出、`PROVENANCE` 不转出**：能力块交纯数据，印章由 core 盖。
 */
export type { ModelVisibleProjector, Projection } from './model-visible.js';
/*
 * 失败预算的自救提醒。同上：注册那一句在 `model-visible.ts`，不在这里。
 */
export {
  FAILURE_GUIDANCE_EVENT,
  FAILURE_GUIDANCE_THRESHOLDS,
  failureGuidanceEvent,
  projectFailureGuidance,
  type FailureGuidanceEvent,
  type FailureGuidanceInput,
  type FailureGuidancePayload,
} from './failure-guidance.js';
/*
 * 语言提醒的事件与投影函数。**注册那一句不在这里**，在 `model-visible.ts` 与 core
 * 自带那四条并排——理由见 `language-reminder.ts` 末尾那段（分家会让跳闸用例扫不到它）。
 */
export {
  LANGUAGE_REMINDER_EVENT,
  LANGUAGE_REMINDER_TEXT,
  languageReminderEvent,
  projectLanguageReminder,
  type LanguageReminderEvent,
  type LanguageReminderPayload,
} from './language-reminder.js';
export {
  MODEL_VISIBLE_DUPLICATE_CODE,
  ModelVisibleRegistryError,
  modelVisibleKeys,
  modelVisibleProjectorOf,
  projectionKeyOf,
  registerModelVisibleEvent,
} from './model-visible.js';

export { replayEvents } from './replay.js';
export {
  ProjectionMaterializationError,
  canonicalSessionEventDigest,
  inspectProjectionMaterialization,
  type ProjectionMaterializationErrorCode,
  type ProjectionMaterializationIndex,
} from './projection-materialization.js';
export { createSessionApprovalRuleReader, foldSessionApprovalRules } from './approval.js';
export type { DeriveOptions, ModelHistory } from './derive.js';
export { deriveMessages, maskBoundaryOf } from './derive.js';

export type {
  ForkSessionInput,
  RecordsOptions,
  SessionAppended,
  SessionErrorCode,
  SessionLog,
  SessionLogOptions,
} from './log.js';
export {
  SESSION_EVENT_APPENDED,
  SessionError,
  forkSession,
  openSessionLog,
  streamIdForSession,
} from './log.js';

export type { InvariantOptions } from './invariant.js';
export {
  MODEL_VISIBLE_NOT_LOGGED,
  ModelVisibleNotLoggedError,
  assertModelVisibleLogged,
} from './invariant.js';

export type {
  AssembleOptions,
  ModelRequestAssembler,
  ModelRequestAssemblerOptions,
} from './request.js';
export { createModelRequestAssembler } from './request.js';
export {
  SESSION_HOLDER_EVENT,
  SESSION_HOLDER_UNAVAILABLE_CODE,
  sessionHolderNotice,
  type SessionHolderNotice,
  type SessionHolderStanding,
  sessionHolderEvent,
  sessionHolderOf,
} from './session-holder.js';

export {
  HISTORY_REVISION_TYPE,
  historyRevisionOf,
  historyRevisionEvent,
  filterHistoryRecords,
} from './history-revision.js';

export { rebaseForkRecords, assertForkPresentationBoundary } from './fork-rebase.js';
