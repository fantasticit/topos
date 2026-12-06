import { assertSafePathSegment } from '@topos/core';
import type { ToposHost } from './host.js';
import {
  exclusivePreference,
  preferenceDocuments,
  preferenceError,
  readPreference,
} from './preference-documents.js';
import {
  DEFAULT_TASK_PREFERENCES,
  decodeTaskPreferences,
  readTaskPreferences,
  type TaskPreferences,
} from './task-preferences.js';
import { readSessionLog } from './session-logs.js';

export interface TaskPreferenceSnapshot {
  readonly version: 1;
  readonly userId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly value: TaskPreferences;
}
export async function freezeInputPreferences(
  host: ToposHost,
  sessionId: string,
): Promise<TaskPreferenceSnapshot> {
  const workspaceId = host.sessions.require(sessionId).workspaceId;
  const records = await readSessionLog(host, workspaceId, sessionId);
  return freezeTaskPreferences(
    host,
    workspaceId,
    sessionId,
    records.some(({ value }) => value.type === 'user.message'),
  );
}
/** 首次提交冻结；运行与导出只读取，不重新冻结。 */
export async function freezeTaskPreferences(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  hasHistory = false,
): Promise<TaskPreferenceSnapshot> {
  await host.workspaceOf(workspaceId);
  const docs = preferenceDocuments(host, workspaceId);
  return exclusivePreference(docs, snapshotKey(sessionId), async () => {
    const found = await readTaskPreferenceSnapshot(host, workspaceId, sessionId);
    if (found !== null) {
      return found;
    }
    const snapshot: TaskPreferenceSnapshot = {
      version: 1,
      userId: host.userId,
      workspaceId,
      sessionId,
      value: hasHistory ? DEFAULT_TASK_PREFERENCES : await readTaskPreferences(host),
    };
    await docs.write(snapshotKey(sessionId), JSON.stringify(snapshot));
    return snapshot;
  });
}
function snapshotKey(sessionId: string): string {
  return `session-defaults/${assertSafePathSegment(sessionId, 'sessionId')}.json`;
}
export async function readTaskPreferenceSnapshot(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<TaskPreferenceSnapshot | null> {
  return readPreference(preferenceDocuments(host, workspaceId), snapshotKey(sessionId), (raw) => {
    const row = raw as TaskPreferenceSnapshot | null;
    if (
      row === null ||
      row.version !== 1 ||
      row.userId !== host.userId ||
      row.workspaceId !== workspaceId ||
      row.sessionId !== sessionId
    ) {
      throw preferenceError();
    }
    return {
      version: 1,
      userId: host.userId,
      workspaceId,
      sessionId,
      value: decodeTaskPreferences(row.value),
    };
  });
}
