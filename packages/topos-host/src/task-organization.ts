import type { ToposHost } from './host.js';
import type { TaskRef } from './task-metadata.js';
import { requireTaskWorkspace } from './task-metadata.js';
import {
  exclusivePreference,
  preferenceDocuments,
  preferenceError,
  readPreference,
} from './preference-documents.js';
/**
 * 每个任务的组织信息。早先的收件箱写过延期与已读位置等字段，旧文档里可能还在：读入后原样
 * 保留、不再解释（收件箱已于 2026-12-02 删除）。
 */
export interface TaskOrganization {
  revision: number;
  notificationsMuted: boolean;
  tagIds: string[];
  /**
   * 用户在侧栏上把它置顶了。与插件经会话呈现下发的 `pinned` 是两件事：那一份由插件说了算，
   * 这一份是用户自己的整理，只有用户改得动。旧文档里没有这一格，读入时按未置顶处理。
   */
  pinned: boolean;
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
  tagIds: [],
  pinned: false,
});
/** 可经 `task.organize.patch` 改写的布尔格。其余字段各有专门的入口（标签走 `task.tags.*`）。 */
const PATCHABLE_FLAGS = new Set(['notificationsMuted', 'pinned']);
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
export function taskOrganizationOf(doc: OrganizationDocument, ref: TaskRef): TaskOrganization {
  const value = doc.tasks.find((row) => refEquals(row.ref, ref))?.value;
  return value === undefined ? emptyOrganization() : { ...value, pinned: value.pinned === true };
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
export async function patchTaskOrganization(
  host: ToposHost,
  ref: TaskRef,
  expectedRevision: number,
  patch: Record<string, unknown>,
) {
  await requireTaskWorkspace(host, ref);
  if (
    Object.entries(patch).some(
      ([key, value]) => !PATCHABLE_FLAGS.has(key) || typeof value !== 'boolean',
    )
  ) {
    throw preferenceError('INVALID_PARAMS');
  }
  return mutateOrganization(host, (doc) => {
    const current = writableOrganization(doc, ref);
    if (current.revision !== expectedRevision) {
      throw preferenceError('PREFERENCE_CONFLICT');
    }
    Object.assign(current, patch);
    current.revision++;
    return { ...current, pinned: current.pinned === true };
  });
}
/** 静音只控制通知投递；未读和审批事实保持不变。 */
export async function taskNotificationsAllowed(host: ToposHost, ref: TaskRef) {
  return !(await readTaskOrganization(host, ref)).notificationsMuted;
}
