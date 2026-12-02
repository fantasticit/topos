import { taskHistorySnapshot } from './history/history-snapshot.js';
import { describeLocaleError } from './locale-errors.js';
import { readMessageExport } from './history/message-export.js';
import { resendHistoryInput, cancelHistoryOperation } from './history/history-resend.js';
import { auxiliaryPurpose, readAuxiliaryRoute, saveAuxiliaryRoute } from './auxiliary/routes.js';
import {
  generateAuxiliary,
  cancelAuxiliary,
  auxiliaryCallStatus,
  listAuxiliaryCalls,
} from './auxiliary/calls.js';
import { taskAttentionSnapshot, wakeTask, completeInboxTask } from './task-attention.js';
import { listTaskRecovery, continueTaskRecovery, readTaskRecovery } from './task-recovery.js';
import {
  searchHistory,
  historyIndexStatus,
  taskHistoryNavigation,
  type HistorySearchQuery,
} from './history/history-search.js';
import type { ToposHost } from './host.js';
import { asRecord, requiredString } from './json-rpc.js';
import { readTaskHistory, type MessageAnchor } from './history/history-read.js';
import { previewTaskHistory, type HistoryOperation } from './history/history-preview.js';
import {
  commitTaskHistory,
  listTaskBranches,
  readHistoryOperation,
} from './history/history-commit.js';
import { readTaskOrganization, patchTaskOrganization } from './task-organization.js';
import {
  listTaskTags,
  saveTaskTag,
  attachTaskTag,
  reorderTaskTags,
  previewTagDeletion,
  commitTagDeletion,
} from './task-tags/catalog.js';
import {
  readViewPreferences,
  saveViewPreferences,
  readNavigationPreferences,
  saveNavigationPreferences,
} from './view-preferences.js';
import { readLocalePreferences, saveLocalePreferences } from './locale-preferences.js';
export const taskRefOf = (params: Record<string, unknown>) => ({
  workspaceId: requiredString(params, 'workspaceId'),
  sessionId: requiredString(params, 'sessionId'),
});
type Handler = (host: ToposHost, params: Record<string, unknown>, signal?: AbortSignal) => unknown;
export const q1TaskMethods: Record<string, Handler> = {
  'auxiliary.route.get': (h, p) => readAuxiliaryRoute(h, auxiliaryPurpose(p.purpose)),
  'auxiliary.route.set': (h, p) =>
    saveAuxiliaryRoute(h, auxiliaryPurpose(p.purpose), p.expectedRevision as number, p.value),
  'auxiliary.generate': (h, p, signal) =>
    generateAuxiliary(
      h,
      {
        ref: taskRefOf(p),
        purpose: auxiliaryPurpose(p.purpose),
        requestId: requiredString(p, 'requestId'),
        healthCheck: p.healthCheck === true,
      },
      signal,
    ),
  'auxiliary.cancel': (h, p) => cancelAuxiliary(h, requiredString(p, 'requestId')),
  'auxiliary.status': (h, p) => auxiliaryCallStatus(h, requiredString(p, 'requestId')),
  'auxiliary.usage': (h) => listAuxiliaryCalls(h),
  'task.attention.snapshot': (h, _p, signal) => taskAttentionSnapshot(h, signal),
  'task.inbox.wake': (h, p) => wakeTask(h, taskRefOf(p)),
  'task.inbox.complete': (h, p) => completeInboxTask(h, taskRefOf(p)),
  'task.recovery.list': (h, _p, signal) => listTaskRecovery(h, signal),
  'task.recovery.status': (h, p) => readTaskRecovery(h, requiredString(p, 'requestId')),
  'task.recovery.continue': (h, p, signal) =>
    continueTaskRecovery(
      h,
      {
        ref: taskRefOf(p),
        runId: requiredString(p, 'runId'),
        expectedRevision: p.expectedRevision as number,
        requestId: requiredString(p, 'requestId'),
        continueAsNew: p.continueAsNew === true,
      },
      signal,
    ),
  'history.search': (h, p, signal) => searchHistory(h, p as unknown as HistorySearchQuery, signal),
  'history.index.status': (h) => historyIndexStatus(h),
  'task.history.navigation': (h, p) => taskHistoryNavigation(h, taskRefOf(p)),
  'task.history.resend': (h, p) =>
    resendHistoryInput(h, {
      operationId: requiredString(p, 'operationId'),
      modelProfileId: requiredString(p, 'modelProfileId'),
      sandboxMode: requiredString(p, 'sandboxMode') as 'read-only' | 'workspace-write',
    }),
  'task.history.cancel': (h, p) => cancelHistoryOperation(h, requiredString(p, 'operationId')),
  'locale.error.describe': (h, p) => describeLocaleError(h, requiredString(p, 'code')),
  'task.history.export-content': (h, p) =>
    readMessageExport(h, taskRefOf(p), asRecord(p.anchor, 'anchor') as unknown as MessageAnchor),
  'task.history.snapshot': (h, p) =>
    taskHistorySnapshot(h, taskRefOf(p), p.expectedRevision as number),
  'task.history.read': (h, p) => readTaskHistory(h, taskRefOf(p)),
  'task.history.preview': (h, p) =>
    previewTaskHistory(
      h,
      taskRefOf(p),
      asRecord(p.anchor, 'anchor') as unknown as MessageAnchor,
      requiredString(p, 'operation') as HistoryOperation,
    ),
  'task.history.commit': (h, p, signal) =>
    commitTaskHistory(
      h,
      {
        ref: taskRefOf(p),
        previewId: requiredString(p, 'previewId'),
        requestId: requiredString(p, 'requestId'),
        expectedRevision: p.expectedRevision as number,
        restoreFiles: p.restoreFiles === true,
        ...(p.replacementText === undefined
          ? {}
          : { replacementText: p.replacementText as string }),
      },
      signal,
    ),
  'task.history.operation': (h, p) => readHistoryOperation(h, requiredString(p, 'operationId')),
  'task.branches.list': (h, p) => listTaskBranches(h, taskRefOf(p)),
  'task.organize.get': (h, p) => readTaskOrganization(h, taskRefOf(p)),
  'task.organize.patch': (h, p) =>
    patchTaskOrganization(
      h,
      taskRefOf(p),
      p.expectedRevision as number,
      asRecord(p.patch, 'patch'),
    ),
  'task.tags.list': (h) => listTaskTags(h),
  'task.tags.create': (h, p) =>
    saveTaskTag(h, {
      name: p.name,
      colorToken: p.colorToken,
      expectedRevision: p.expectedRevision as number,
    }),
  'task.tags.update': (h, p) =>
    saveTaskTag(h, {
      id: requiredString(p, 'tagId'),
      name: p.name,
      colorToken: p.colorToken,
      expectedRevision: p.expectedRevision as number,
    }),
  'task.tags.reorder': (h, p) => reorderTaskTags(h, p.ids, p.expectedRevision as number),
  'task.tags.attach': (h, p) => attachTaskTag(h, taskRefOf(p), requiredString(p, 'tagId'), true),
  'task.tags.detach': (h, p) => attachTaskTag(h, taskRefOf(p), requiredString(p, 'tagId'), false),
  'task.tags.delete.preview': (h, p) => previewTagDeletion(h, requiredString(p, 'tagId')),
  'task.tags.delete.commit': (h, p) => commitTagDeletion(h, requiredString(p, 'token')),
  'task.view-preferences.get': (h, p) => readViewPreferences(h, p.mode),
  'task.view-preferences.set': (h, p) =>
    saveViewPreferences(h, p.mode, p.expectedRevision as number, p.value),
  'navigation.preferences.get': (h) => readNavigationPreferences(h),
  'navigation.preferences.set': (h, p) =>
    saveNavigationPreferences(h, p.expectedRevision as number, p.value),
  'locale.preferences.get': (h) => readLocalePreferences(h),
  'locale.preferences.set': (h, p) =>
    saveLocalePreferences(h, p.expectedRevision as number, p.requested),
};
