export { taskHistorySnapshot } from './history/history-snapshot.js';
/** 任务能力公共入口；外部客户端优先调用同名控制面 RPC，插件不依赖宿主实现。 */
export { readTaskHistory, type MessageAnchor } from './history/history-read.js';
export {
  previewTaskHistory,
  type HistoryOperation,
  type HistoryPreview,
} from './history/history-preview.js';
export {
  commitTaskHistory,
  readHistoryOperation,
  listTaskBranches,
  type HistoryCommit,
  type HistoryResult,
} from './history/history-commit.js';
export { resendHistoryInput, cancelHistoryOperation } from './history/history-resend.js';
export { readMessageExport } from './history/message-export.js';
export {
  searchHistory,
  historyIndexStatus,
  taskHistoryNavigation,
  type HistorySearchQuery,
} from './history/history-search.js';
export {
  readTaskOrganization,
  patchTaskOrganization,
  taskNotificationsAllowed,
  type TaskOrganization,
  type TaskTag,
  type Snooze,
} from './task-organization.js';
export {
  listTaskTags,
  saveTaskTag,
  attachTaskTag,
  reorderTaskTags,
  previewTagDeletion,
  commitTagDeletion,
} from './task-tags/catalog.js';
export {
  taskAttention,
  taskAttentionSnapshot,
  wakeTask,
  completeInboxTask,
  type InboxSection,
} from './task-attention.js';
export { listTaskRecovery, continueTaskRecovery, readTaskRecovery } from './task-recovery.js';
export {
  readViewPreferences,
  saveViewPreferences,
  readNavigationPreferences,
  saveNavigationPreferences,
  type ViewPreferences,
  type SavedValue,
} from './view-preferences.js';
export {
  readLocalePreferences,
  saveLocalePreferences,
  effectiveLocale,
  type LocalePreference,
} from './locale-preferences.js';
export { describeLocaleError } from './locale-errors.js';
export {
  readAuxiliaryRoute,
  saveAuxiliaryRoute,
  type AuxiliaryPurpose,
  type AuxiliaryRoute,
} from './auxiliary/routes.js';
export {
  generateAuxiliary,
  cancelAuxiliary,
  auxiliaryCallStatus,
  listAuxiliaryCalls,
  type AuxiliaryCall,
} from './auxiliary/calls.js';
export { serializeSessionOperation } from './session-operation-gate.js';
