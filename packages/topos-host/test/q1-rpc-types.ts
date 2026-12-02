import type { taskHistorySnapshot } from '@/history/history-snapshot.js';
import type { readMessageExport } from '@/history/message-export.js';
import type { describeLocaleError } from '@/locale-errors.js';
import type { resendHistoryInput } from '@/history/history-resend.js';
import type { readTaskHistory } from '@/history/history-read.js';
import type { previewTaskHistory } from '@/history/history-preview.js';
import type {
  commitTaskHistory,
  listTaskBranches,
  readHistoryOperation,
} from '@/history/history-commit.js';
import type { searchHistory, taskHistoryNavigation } from '@/history/history-search.js';
import type { readTaskOrganization, patchTaskOrganization } from '@/task-organization.js';
import type {
  saveTaskTag,
  attachTaskTag,
  previewTagDeletion,
  commitTagDeletion,
} from '@/task-tags/catalog.js';
import type { readViewPreferences, saveViewPreferences } from '@/view-preferences.js';
import type { readLocalePreferences, saveLocalePreferences } from '@/locale-preferences.js';
import type { readTaskPreferences } from '@/task-preferences.js';
import type { renameTask } from '@/task-metadata.js';
import type { taskAttentionSnapshot, wakeTask, completeInboxTask } from '@/task-attention.js';
import type { listTaskRecovery, continueTaskRecovery } from '@/task-recovery.js';
import type { saveAuxiliaryRoute } from '@/auxiliary/routes.js';
import type { cancelAuxiliary, readAuxiliaryCall, generateAuxiliary } from '@/auxiliary/calls.js';
type Result<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;
export interface Q1RpcResults {
  'task.history.snapshot': Result<typeof taskHistorySnapshot>;
  'auxiliary.cancel': Result<typeof cancelAuxiliary>;
  'auxiliary.status': Result<typeof readAuxiliaryCall>;
  'task.history.export-content': Result<typeof readMessageExport>;
  'locale.error.describe': Result<typeof describeLocaleError>;
  'task.history.resend': Result<typeof resendHistoryInput>;
  'task.history.read': Result<typeof readTaskHistory>;
  'task.history.preview': Result<typeof previewTaskHistory>;
  'task.history.commit': Result<typeof commitTaskHistory>;
  'task.history.operation': Result<typeof readHistoryOperation>;
  'task.branches.list': Result<typeof listTaskBranches>;
  'task.history.navigation': Result<typeof taskHistoryNavigation>;
  'history.search': Result<typeof searchHistory>;
  'task.organize.get': Result<typeof readTaskOrganization>;
  'task.organize.patch': Result<typeof patchTaskOrganization>;
  'task.tags.create': Result<typeof saveTaskTag>;
  'task.tags.attach': Result<typeof attachTaskTag>;
  'task.tags.delete.preview': Result<typeof previewTagDeletion>;
  'task.tags.delete.commit': Result<typeof commitTagDeletion>;
  'task.view-preferences.get': Result<typeof readViewPreferences>;
  'task.view-preferences.set': Result<typeof saveViewPreferences>;
  'locale.preferences.get': Result<typeof readLocalePreferences>;
  'locale.preferences.set': Result<typeof saveLocalePreferences>;
  'desktop.task-preferences.read': Result<typeof readTaskPreferences>;
  'session.rename': Result<typeof renameTask>;
  'task.attention.snapshot': Result<typeof taskAttentionSnapshot>;
  'task.inbox.wake': Result<typeof wakeTask>;
  'task.inbox.complete': Result<typeof completeInboxTask>;
  'task.recovery.list': Result<typeof listTaskRecovery>;
  'task.recovery.continue': Result<typeof continueTaskRecovery>;
  'auxiliary.route.set': Result<typeof saveAuxiliaryRoute>;
  'auxiliary.generate': Result<typeof generateAuxiliary>;
}
