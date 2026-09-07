/**
 * `src/render/` —— 终端呈现。
 *
 * 本目录**不认识协议**（由 ESLint 强制）：它的输入是 `types.ts` 里那套呈现词汇，
 * 帧到视图事件的翻译在 `src/view/`。换掉 ink 只需要重写本目录，
 * `src/transport/` 与 `src/view/` 一行不动。
 */
export type {
  ActiveSegment,
  ActiveTool,
  ApprovalChoice,
  ApprovalCandidateView,
  ArtifactPublishedView,
  ArtifactSupersededView,
  ApprovalPromptView,
  BoundaryKind,
  BoundaryView,
  FrozenArtifact,
  FrozenBody,
  FrozenEntry,
  FrozenNote,
  FrozenPrompt,
  FrozenText,
  FrozenTool,
  FrozenTurn,
  InputChoiceView,
  InputPromptView,
  NoteLevel,
  NoteView,
  PromptAnswer,
  PromptBody,
  PromptClosedView,
  PromptOpenedView,
  PromptOutcome,
  PromptView,
  RunFinishedView,
  RunOutcome,
  RunStartedView,
  RunSummary,
  TextEndView,
  TextView,
  ToolCategory,
  ToolFinishedView,
  ToolOutcome,
  ToolProgressView,
  ToolStartedView,
  TranscriptState,
  TransientNotice,
  ViewChannel,
  ViewEvent,
} from './types.js';
export {
  APPROVAL_CHOICES,
  BOUNDARY_KINDS,
  NOTE_LEVELS,
  PROMPT_OUTCOMES,
  RUN_OUTCOMES,
  TOOL_CATEGORIES,
  TOOL_OUTCOMES,
  VIEW_CHANNELS,
} from './types.js';

export type { CollapsedOutput, ProgressFacts, ProgressState, TranscriptLedger } from './model.js';
export {
  EMPTY_TRANSCRIPT,
  PROGRESS_LIMIT,
  RECENT_LIMIT,
  advanceProgress,
  collapseOutput,
  compactProgress,
  createLedger,
  orderedActiveTools,
  progressText,
  reduceAll,
  reduceTranscript,
  sealProgress,
} from './model.js';

/** 持续会话：跨轮次的归约与会话级事实（design D4）。 */
export { NOTICE_LIMIT, emptyReplView, reduceRepl, reduceReplAll } from './session-model.js';
export type { ReplEvent, ReplViewState, TurnEvent } from './session-model.js';

/** 瞬时区：通知在这里，**不在对话流里**（design D4 第 4 条）。 */
export { NoticePanel, noticeLine } from './notice.js';

/** 上下文用量：口径与窗口都由配置说了算，这里一个都不猜（design D5）。 */
export { USAGE_SCOPES, contextUsage, formatContextUsage, groupDigits } from './usage.js';
export type { ContextUsage, UsageScope, UsageSettings } from './usage.js';

export type { Coalescer, CoalescerOptions, TimerHandle } from './frame-batch.js';
export { FRAME_INTERVAL_MS, createCoalescer } from './frame-batch.js';

export type {
  EventSource,
  ReducedOptions,
  TranscriptOptions,
  ViewEventSource,
} from './use-transcript.js';
export { useReduced, useTranscript } from './use-transcript.js';

export type { TranscriptAppProps } from './app.js';
export { FrozenRow, RunFooter, Transcript, TranscriptApp } from './app.js';

/** 持续会话的整块界面与它的三块：输入框、状态栏 / 横幅、轮次行。 */
export type { ReplAppProps } from './repl-app.js';
export { ReplApp } from './repl-app.js';
export { DRAFT_LIMIT, ReplInput, applyInputKey, draftLine } from './input.js';
export type { InputKeyFacts, InputKeyResult, ReplInputProps } from './input.js';
export {
  WORD_ROTATE_MS,
  WORKING_WORDS,
  Banner,
  StatusBar,
  WorkingLine,
  formatElapsed,
  workingWord,
} from './status-bar.js';
export type { BannerFacts, StatusFacts, WorkingLineProps } from './status-bar.js';
export { FrozenTurnRow } from './turn.js';

export { ActiveToolPanel, ActiveToolRow, ExpandedOutputPanel, FrozenToolRow } from './tools.js';
export { ActiveStreamPanel, ActiveSegmentBlock, FrozenNoteRow, FrozenTextBlock } from './stream.js';

/**
 * 产出行：措辞与算式（三处共用）在 `artifact.ts`，ink 那一半在 `artifact-row.tsx`。
 * 分成两个文件不是洁癖——命令面与非交互打印器都要用前者，而它们没有终端。
 */
export {
  ARTIFACT_GET_COMMAND,
  EXCERPT_EXPAND_LINES,
  artifactGetCommand,
  artifactHeadline,
  excerptLineCount,
  excerptLines,
  formatBytes,
  supersededText,
} from './artifact.js';
export { EXCERPT_LINES, ExpandedArtifactPanel, FrozenArtifactRow } from './artifact-row.js';
export type { ActivePromptProps, PromptKeyResult } from './prompt.js';
export {
  ANSWER_LIMIT,
  APPROVAL_KEYS,
  ActivePromptPanel,
  FrozenPromptRow,
  PromptPanel,
  applyPromptKey,
} from './prompt.js';
export { asciiMode } from './theme.js';
