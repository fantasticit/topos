import { openSessionLog } from '@topos/core';
import type { ToposHost } from './host.js';
import type { TaskRef } from './task-metadata.js';
import { requireTaskWorkspace } from './task-metadata.js';
import {
  exclusivePreference,
  preferenceDocuments,
  preferenceError,
  readPreference,
} from './preference-documents.js';
export type Snooze =
  { kind: 'indefinite' } | { kind: 'until'; at: string; timeZone: string } | null;
export interface TaskOrganization {
  revision: number;
  notificationsMuted: boolean;
  snooze: Snooze;
  tagIds: string[];
  readThroughActivity: number;
  snoozeThroughSeq?: number;
  snoozeStatusRevision?: number;
  snoozeOwnerEpoch?: string;
}
export interface TaskTag {
  id: string;
  name: string;
  colorToken: string;
  revision: number;
}
export interface OrganizationDocument {
  schemaVersion: 1;
  revision: number;
  catalogRevision: number;
  tags: TaskTag[];
  tasks: Array<{ ref: TaskRef; value: TaskOrganization }>;
}
const KEY = 'task-organization.json';
export const emptyOrganization = (): TaskOrganization => ({
  revision: 0,
  notificationsMuted: false,
  snooze: null,
  tagIds: [],
  readThroughActivity: 0,
});
export const refEquals = (a: TaskRef, b: TaskRef) =>
  a.workspaceId === b.workspaceId && a.sessionId === b.sessionId;
function decode(raw: unknown): OrganizationDocument {
  const doc = raw as OrganizationDocument;
  if (
    doc === null ||
    typeof doc !== 'object' ||
    doc.schemaVersion !== 1 ||
    !Number.isSafeInteger(doc.revision) ||
    !Array.isArray(doc.tags) ||
    !Array.isArray(doc.tasks) ||
    doc.tags.length > 256 ||
    doc.tasks.length > 10000
  ) {
    throw preferenceError();
  }
  return doc;
}
export async function organizationDocument(host: ToposHost): Promise<OrganizationDocument> {
  return (
    (await readPreference(preferenceDocuments(host), KEY, decode)) ?? {
      schemaVersion: 1,
      revision: 0,
      catalogRevision: 0,
      tags: [],
      tasks: [],
    }
  );
}
export async function mutateOrganization<T>(
  host: ToposHost,
  change: (doc: OrganizationDocument) => T | Promise<T>,
): Promise<T> {
  const docs = preferenceDocuments(host);
  return exclusivePreference(docs, KEY, async () => {
    const doc = await organizationDocument(host);
    const result = await change(doc);
    doc.revision++;
    if (doc.tasks.length > 10000) {
      throw preferenceError('ORGANIZATION_LIMIT');
    }
    await docs.write(KEY, JSON.stringify(doc));
    host.emitCatalog('sessions');
    return result;
  });
}
export function taskOrganizationOf(doc: OrganizationDocument, ref: TaskRef) {
  return doc.tasks.find((row) => refEquals(row.ref, ref))?.value ?? emptyOrganization();
}
export function writableOrganization(doc: OrganizationDocument, ref: TaskRef) {
  let row = doc.tasks.find((row) => refEquals(row.ref, ref));
  if (row === undefined) {
    row = { ref, value: emptyOrganization() };
    doc.tasks.push(row);
  }
  return row.value;
}
export async function readTaskOrganization(host: ToposHost, ref: TaskRef) {
  await requireTaskWorkspace(host, ref);
  return taskOrganizationOf(await organizationDocument(host), ref);
}
function validSnooze(raw: unknown): raw is Snooze {
  if (raw === null) {
    return true;
  }
  if (typeof raw !== 'object') {
    return false;
  }
  const value = raw as Record<string, unknown>;
  if (value.kind === 'indefinite') {
    return Object.keys(value).length === 1;
  }
  if (
    value.kind !== 'until' ||
    typeof value.at !== 'string' ||
    typeof value.timeZone !== 'string'
  ) {
    return false;
  }
  const at = Date.parse(value.at);
  try {
    new Intl.DateTimeFormat('en', { timeZone: value.timeZone });
  } catch {
    return false;
  }
  return (
    Number.isFinite(at) &&
    at > Date.now() &&
    at < Date.now() + 366 * 86400000 &&
    new Date(at).toISOString() === value.at
  );
}
export async function patchTaskOrganization(
  host: ToposHost,
  ref: TaskRef,
  expectedRevision: number,
  patch: Record<string, unknown>,
) {
  const workspace = await requireTaskWorkspace(host, ref);
  if (
    Object.keys(patch).some(
      (k) => !['notificationsMuted', 'snooze', 'readThroughActivity'].includes(k),
    ) ||
    (patch.notificationsMuted !== undefined && typeof patch.notificationsMuted !== 'boolean') ||
    (patch.snooze !== undefined && !validSnooze(patch.snooze)) ||
    (patch.readThroughActivity !== undefined &&
      (!Number.isSafeInteger(patch.readThroughActivity) ||
        (patch.readThroughActivity as number) < 0))
  ) {
    throw preferenceError('INVALID_PARAMS');
  }
  const snoozeThroughSeq =
    patch.snooze === undefined || patch.snooze === null
      ? undefined
      : await openSessionLog({ store: workspace.events, sessionId: ref.sessionId }).lastSeq();
  const snoozeStatusRevision = host.sessions.get(ref.sessionId)?.statusRevision ?? 0;
  return mutateOrganization(host, (doc) => {
    const current = writableOrganization(doc, ref);
    if (current.revision !== expectedRevision) {
      throw preferenceError('PREFERENCE_CONFLICT');
    }
    Object.assign(current, patch);
    if (snoozeThroughSeq !== undefined) {
      current.snoozeThroughSeq = snoozeThroughSeq;
      current.snoozeStatusRevision = snoozeStatusRevision;
      current.snoozeOwnerEpoch = host.lifecycleId;
    }
    current.revision++;
    return current;
  });
}
/** 静音只控制通知投递；未读和审批事实保持不变。 */
export async function taskNotificationsAllowed(host: ToposHost, ref: TaskRef) {
  return !(await readTaskOrganization(host, ref)).notificationsMuted;
}

export async function clearTaskSnooze(host: ToposHost, ref: TaskRef) {
  const current = taskOrganizationOf(await organizationDocument(host), ref);
  if (current.snooze === null) {
    return;
  }
  await mutateOrganization(host, (doc) => {
    const value = writableOrganization(doc, ref);
    value.snooze = null;
    value.revision++;
  });
}
