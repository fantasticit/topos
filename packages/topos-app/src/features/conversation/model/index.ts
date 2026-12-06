export {
  NO_DOCK_PLUGINS,
  activeDockViewOf,
  type DockPlugins,
} from '@/features/conversation/model/activity/active-dock.js';
export type { BackgroundProcessPort } from '@/features/conversation/model/activity/background-processes.js';
export { draftImageAttachmentPaths } from '@/features/conversation/model/attachments/attachment-text.js';
export {
  failedInputOf,
  inputHistoryOf,
} from '@/features/conversation/model/composer/input-history.js';
export type { ConversationService } from '@/features/conversation/model/conversation-service.js';
export {
  applyQueueEnvelope,
  type QueueRestoring,
  type QueueSnapshots,
} from '@/features/conversation/model/queue/session-queue.js';
export {
  answeredPartsOf,
  headRequest,
  withoutRequest,
  type RequestAnswer,
  type RequestOutcomeEntry,
  type RequestOutcomeStatus,
} from '@/features/conversation/model/requests/pending-request.js';
export { runInFlight } from '@/features/conversation/model/run-phase.js';
export { latestSessionFileOf } from '@/features/conversation/model/session-artifacts.js';
export { transcriptFilesOf } from '@/features/conversation/model/session-files.js';
export {
  applySessionMaterializationFrame,
  sessionMaterializationPending,
} from '@/features/conversation/model/session-materialization.js';
export { SESSION_PHASE_LABELS } from '@/features/conversation/model/session-phase.js';
export {
  relativeSessionTime,
  sessionDateTime,
} from '@/features/conversation/model/session-time.js';
export { titledSessions } from '@/features/conversation/model/session-title.js';
export { type UiSession } from '@/features/conversation/model/session.js';
export {
  derivedSessionReadable,
  type DerivedSessionLogPort,
} from '@/features/conversation/model/transcript/derived-session-log.js';
export {
  lastUserRowId,
  lastUserSignal,
} from '@/features/conversation/model/transcript/last-user-row.js';
export { isMutedNotice } from '@/features/conversation/model/transcript/notice-fields.js';
export {
  applyFrame,
  applyFrameWith,
  emptyTranscript,
  frameRunIdOf,
  groupTurns,
  seenKeyOf,
  visibleRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
export {
  type FoldBatch,
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';

export type { UploadFeedback } from './composer/attachments.js';
export { composerActivityOf } from './composer/composer-activity.js';

export type { RuntimeTaskControl, RuntimeTaskControlPort } from './task-runtime-controls.js';
export { taskViewSessions, type TaskViewFact, type TaskViewPreference } from './task-view.js';
export { nextAttentionSessionId, trackUnviewed, type PhaseSnapshot } from './unviewed.js';
export { splitPinnedSessions } from './pinned-sessions.js';
