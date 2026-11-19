export type { BackgroundProcessPort } from '@/features/conversation/model/activity/background-processes.js';
export {
  activeDockViewOf,
  NO_DOCK_PLUGINS,
  type DockPlugins,
} from '@/features/conversation/model/activity/active-dock.js';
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
export { titledSessions } from '@/features/conversation/model/session-title.js';
export { type UiSession } from '@/features/conversation/model/session.js';
export {
  applySessionMaterializationFrame,
  sessionMaterializationPending,
} from '@/features/conversation/model/session-materialization.js';
export { isMutedNotice } from '@/features/conversation/model/transcript/notice-fields.js';
export {
  derivedSessionReadable,
  type DerivedSessionLogPort,
} from '@/features/conversation/model/transcript/derived-session-log.js';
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
export {
  lastUserRowId,
  lastUserSignal,
} from '@/features/conversation/model/transcript/last-user-row.js';
export {
  relativeSessionTime,
  sessionDateTime,
} from '@/features/conversation/model/session-time.js';
export { SESSION_PHASE_LABELS } from '@/features/conversation/model/session-phase.js';
export {
  inputHistoryOf,
  failedInputOf,
} from '@/features/conversation/model/composer/input-history.js';

export type { UploadFeedback } from './composer/attachments.js';
export { composerActivityOf } from './composer/composer-activity.js';
