import { saveTaskExport } from './task-export-save.js';
import type { ToposHost } from './host.js';
import { requiredString } from './json-rpc.js';
import { readTaskMetadata, renameTask, requireTaskWorkspace } from './task-metadata.js';
import { exportTaskFile } from './task-export.js';
import {
  previewTaskImport,
  commitTaskImport,
  readTaskImport,
  cancelTaskImport,
  discardTaskPreview,
  recoverTaskImports,
} from './task-import.js';
import { taskStatusSnapshot } from './task-status.js';
import { readTaskIslandPreferences, saveTaskIslandPreferences } from './task-island-preferences.js';
import { HostError } from './errors.js';
import { readTaskEvidence } from './task-evidence.js';

function refOf(params: Record<string, unknown>) {
  return {
    workspaceId: requiredString(params, 'workspaceId'),
    sessionId: requiredString(params, 'sessionId'),
  };
}
export const taskMethods = {
  'task.export.save-default': saveTaskExport,
  'task.evidence': (host: ToposHost, params: Record<string, unknown>) =>
    readTaskEvidence(host, refOf(params)),
  'task-import.recover': (host: ToposHost) => recoverTaskImports(host),
  'task-status.snapshot': (host: ToposHost) => taskStatusSnapshot(host),
  'task-island.preferences.get': (host: ToposHost) => readTaskIslandPreferences(host),
  'task-island.preferences.set': (host: ToposHost, params: Record<string, unknown>) =>
    saveTaskIslandPreferences(host, params),
  'task.export': (host: ToposHost, params: Record<string, unknown>) =>
    exportTaskFile(host, [refOf(params)], params.includeAttachments === true),
  'task-import.preview': (host: ToposHost, params: Record<string, unknown>) =>
    previewTaskImport(
      host,
      requiredString(params, 'content'),
      requiredString(params, 'workspaceId'),
    ),
  'task-import.commit': (host: ToposHost, params: Record<string, unknown>) => {
    if (!Array.isArray(params.keys) || !params.keys.every((key) => typeof key === 'string')) {
      throw new HostError('INVALID_PARAMS', '任务选择无效。请重新预览文件。');
    }
    return commitTaskImport(
      host,
      requiredString(params, 'previewId'),
      requiredString(params, 'workspaceId'),
      params.keys,
      requiredString(params, 'requestId'),
    );
  },
  'task-import.status': (host: ToposHost, params: Record<string, unknown>) =>
    readTaskImport(host, requiredString(params, 'requestId')),
  'task-import.cancel': (host: ToposHost, params: Record<string, unknown>) =>
    cancelTaskImport(host, requiredString(params, 'requestId')),
  'task-import.discard': (host: ToposHost, params: Record<string, unknown>) =>
    discardTaskPreview(host, requiredString(params, 'previewId')),
  'session.rename': (host: ToposHost, params: Record<string, unknown>) =>
    renameTask(
      host,
      refOf(params),
      requiredString(params, 'title'),
      params.expectedRevision as number,
    ),
  'session.metadata': async (host: ToposHost, params: Record<string, unknown>) => {
    const ref = refOf(params);
    return (
      (await readTaskMetadata(await requireTaskWorkspace(host, ref), ref.sessionId)) ?? {
        revision: 0,
      }
    );
  },
};
