import { randomUUID, createHash } from 'node:crypto';
import type { ToposHost } from '../host.js';
import type { TaskRef } from '../task-metadata.js';
import { requireTaskWorkspace } from '../task-metadata.js';
import { preferenceDocuments, preferenceError } from '../preference-documents.js';
import {
  mutateOrganization,
  organizationDocument,
  writableOrganization,
  type OrganizationDocument,
  type TaskTag,
} from '../task-organization.js';
const COLORS = [
  'neutral',
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'cyan',
  'indigo',
  'white',
  'coral',
];
function validName(name: unknown): string {
  if (
    typeof name !== 'string' ||
    name.trim().length === 0 ||
    [...name.trim()].length > 80 ||
    [...name].some((char) => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127)
  ) {
    throw preferenceError('INVALID_TAG');
  }
  return name.trim();
}
function tagOf(doc: OrganizationDocument, id: string) {
  const tag = doc.tags.find((t) => t.id === id);
  if (tag === undefined) {
    throw preferenceError('TAG_NOT_FOUND');
  }
  return tag;
}
function assertUnique(doc: OrganizationDocument, name: string, id?: string) {
  if (
    doc.tags.some((t) => t.id !== id && t.name.toLocaleLowerCase() === name.toLocaleLowerCase())
  ) {
    throw preferenceError('TAG_NAME_CONFLICT');
  }
}
export async function listTaskTags(host: ToposHost) {
  const doc = await organizationDocument(host);
  return { revision: doc.catalogRevision, tags: doc.tags, supportedColors: COLORS };
}
export async function saveTaskTag(
  host: ToposHost,
  input: { id?: string; name: unknown; colorToken: unknown; expectedRevision: number },
) {
  const name = validName(input.name);
  if (typeof input.colorToken !== 'string' || !COLORS.includes(input.colorToken)) {
    throw preferenceError('INVALID_TAG_COLOR');
  }
  return mutateOrganization(host, (doc) => {
    assertUnique(doc, name, input.id);
    if (input.id !== undefined) {
      const tag = tagOf(doc, input.id);
      if (tag.revision !== input.expectedRevision) {
        throw preferenceError('TAG_CONFLICT');
      }
      Object.assign(tag, { name, colorToken: input.colorToken, revision: tag.revision + 1 });
      doc.catalogRevision++;
      return tag;
    }
    if (doc.catalogRevision !== input.expectedRevision || doc.tags.length >= 256) {
      throw preferenceError('TAG_CONFLICT');
    }
    const tag: TaskTag = {
      id: randomUUID(),
      name,
      colorToken: input.colorToken as string,
      revision: 1,
    };
    doc.tags.push(tag);
    doc.catalogRevision++;
    return tag;
  });
}
export async function attachTaskTag(host: ToposHost, ref: TaskRef, tagId: string, attach: boolean) {
  await requireTaskWorkspace(host, ref);
  return mutateOrganization(host, (doc) => {
    tagOf(doc, tagId);
    const value = writableOrganization(doc, ref);
    const ids = new Set(value.tagIds);
    if (attach) {
      ids.add(tagId);
    } else {
      ids.delete(tagId);
    }
    if (ids.size > 32) {
      throw preferenceError('TAG_LIMIT');
    }
    value.tagIds = [...ids];
    value.revision++;
    return value;
  });
}
export async function reorderTaskTags(host: ToposHost, ids: unknown, expectedRevision: number) {
  return mutateOrganization(host, (doc) => {
    if (
      !Array.isArray(ids) ||
      ids.length !== doc.tags.length ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => typeof id === 'string' && doc.tags.some((t) => t.id === id)) ||
      expectedRevision !== doc.catalogRevision
    ) {
      throw preferenceError('TAG_CONFLICT');
    }
    doc.tags = ids.map((id) => tagOf(doc, id as string));
    doc.catalogRevision++;
    return { revision: doc.catalogRevision, tags: doc.tags };
  });
}
function deletionDigest(doc: OrganizationDocument, tagId: string) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        tagOf(doc, tagId),
        doc.tasks.filter((r) => r.value.tagIds.includes(tagId)).map((r) => r.ref),
      ]),
    )
    .digest('hex');
}
export async function previewTagDeletion(host: ToposHost, tagId: string) {
  const doc = await organizationDocument(host);
  const token = randomUUID();
  const plan = { token, tagId, digest: deletionDigest(doc, tagId), expiresAt: Date.now() + 300000 };
  await preferenceDocuments(host).write(`tag-deletions/${token}.json`, JSON.stringify(plan));
  return { token, affectedCount: doc.tasks.filter((r) => r.value.tagIds.includes(tagId)).length };
}
export async function commitTagDeletion(host: ToposHost, token: string) {
  if (!/^[a-f0-9-]{36}$/u.test(token)) {
    throw preferenceError('INVALID_PARAMS');
  }
  const docs = preferenceDocuments(host);
  const raw = await docs.read(`tag-deletions/${token}.json`);
  if (raw === null) {
    throw preferenceError('TAG_PREVIEW_MISSING');
  }
  const plan = JSON.parse(raw) as { tagId: string; digest: string; expiresAt: number };
  return mutateOrganization(host, (doc) => {
    if (plan.expiresAt < Date.now() || deletionDigest(doc, plan.tagId) !== plan.digest) {
      throw preferenceError('TAG_CONFLICT');
    }
    doc.tags = doc.tags.filter((t) => t.id !== plan.tagId);
    doc.catalogRevision++;
    for (const row of doc.tasks) {
      if (row.value.tagIds.includes(plan.tagId)) {
        row.value.tagIds = row.value.tagIds.filter((id) => id !== plan.tagId);
        row.value.revision++;
      }
    }
    return { deleted: true };
  });
}
