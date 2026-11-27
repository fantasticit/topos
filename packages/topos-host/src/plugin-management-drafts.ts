import { randomUUID } from 'node:crypto';
import { userDataDocKey, type DocStore } from '@topos/core';
import { HostError } from './errors.js';
import { requiredString } from './json-rpc.js';

export interface PluginSourceDraft {
  readonly id: string;
  readonly locator: string;
  readonly displayName: string;
  readonly connection: 'not-connected';
  readonly createdAt: number;
  readonly updatedAt: number;
}
export interface PluginDraftInspection {
  readonly candidateId: string;
  readonly digest: string;
  readonly checkedAt: number;
  readonly name: string;
  readonly version: string;
}
export interface PluginPublishDraft {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly summary: string;
  readonly validation: 'not-checked' | 'valid';
  readonly publication: 'not-connected';
  readonly inspection?: PluginDraftInspection;
  readonly createdAt: number;
  readonly updatedAt: number;
}
type Draft = PluginSourceDraft | PluginPublishDraft;
export interface PluginDraftDocument {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly items: readonly Draft[];
}
type Kind = 'sources' | 'publish-drafts';

function fail(code: string): never {
  throw new HostError(code, '插件草稿未能保存，请重新读取草稿并检查输入后重试。');
}

export function previewPluginSource(
  locator: string,
): Pick<PluginSourceDraft, 'locator' | 'displayName' | 'connection'> {
  try {
    if (locator.length > 2048 || [...locator].some((char) => char.charCodeAt(0) < 32)) {
      return fail('PLUGIN_SOURCE_INVALID');
    }
    const url = new URL(locator);
    if (
      url.protocol !== 'https:' ||
      url.username !== '' ||
      url.password !== '' ||
      url.search !== '' ||
      url.hash !== ''
    ) {
      return fail('PLUGIN_SOURCE_INVALID');
    }
    return { locator: url.href, displayName: url.hostname, connection: 'not-connected' };
  } catch {
    return fail('PLUGIN_SOURCE_INVALID');
  }
}

function draftKey(userId: string, kind: Kind): string {
  return userDataDocKey(userId, 'plugin-management', `${kind}.json`);
}

function validItem(value: unknown, kind: Kind): value is Draft {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  const fields =
    kind === 'sources'
      ? ['id', 'locator', 'displayName', 'connection', 'createdAt', 'updatedAt']
      : [
          'id',
          'name',
          'version',
          'summary',
          'validation',
          'publication',
          'inspection',
          'createdAt',
          'updatedAt',
        ];
  if (Object.keys(item).some((key) => !fields.includes(key))) {
    return false;
  }
  if (
    typeof item.id !== 'string' ||
    item.id === '' ||
    !Number.isFinite(item.createdAt) ||
    !Number.isFinite(item.updatedAt)
  ) {
    return false;
  }
  if (kind === 'sources') {
    return (
      typeof item.locator === 'string' &&
      typeof item.displayName === 'string' &&
      item.connection === 'not-connected' &&
      previewPluginSource(item.locator).locator === item.locator
    );
  }
  return (
    ['name', 'version', 'summary'].every((key) => typeof item[key] === 'string') &&
    validInspection(item) &&
    item.publication === 'not-connected'
  );
}

function validInspection(item: Record<string, unknown>): boolean {
  if (item.validation === 'not-checked') {
    return item.inspection === undefined;
  }
  const checked = item.inspection as Partial<PluginDraftInspection> | undefined;
  return (
    item.validation === 'valid' &&
    checked !== undefined &&
    typeof checked.candidateId === 'string' &&
    /^sha256:[a-f0-9]{64}$/u.test(String(checked.digest)) &&
    Number.isFinite(checked.checkedAt) &&
    checked.name === item.name &&
    checked.version === item.version
  );
}

export async function readPluginDrafts(
  docs: DocStore,
  userId: string,
  kind: Kind,
): Promise<PluginDraftDocument> {
  const text = await docs.read(draftKey(userId, kind));
  if (text === null) {
    return { schemaVersion: 1, revision: 0, items: [] };
  }
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (
      Object.keys(parsed).some((key) => !['schemaVersion', 'revision', 'items'].includes(key)) ||
      parsed.schemaVersion !== 1 ||
      !Number.isSafeInteger(parsed.revision) ||
      Number(parsed.revision) < 0 ||
      !Array.isArray(parsed.items) ||
      !parsed.items.every((item) => validItem(item, kind))
    ) {
      return fail('PLUGIN_DRAFT_INVALID');
    }
    if (new Set(parsed.items.map((item: Draft) => item.id)).size !== parsed.items.length) {
      return fail('PLUGIN_DRAFT_INVALID');
    }
    return parsed as unknown as PluginDraftDocument;
  } catch {
    return fail('PLUGIN_DRAFT_INVALID');
  }
}

export async function mutatePluginDrafts(
  docs: DocStore,
  userId: string,
  kind: Kind,
  params: Record<string, unknown>,
  remove = false,
  inspection?: PluginDraftInspection,
): Promise<PluginDraftDocument> {
  if (docs.runExclusive === undefined) {
    return fail('PLUGIN_DRAFT_LOCK_UNAVAILABLE');
  }
  const allowed = remove ? ['id', 'expectedRevision'] : fieldsFor(kind);
  if (Object.keys(params).some((key) => !allowed.includes(key))) {
    return fail('INVALID_PARAMS');
  }
  if (remove) {
    requiredString(params, 'id');
  }
  const key = draftKey(userId, kind);
  return docs.runExclusive(key, async () => {
    const current = await readPluginDrafts(docs, userId, kind);
    if (params.expectedRevision !== current.revision) {
      return fail('PLUGIN_DRAFT_CONFLICT');
    }
    const id = typeof params.id === 'string' ? params.id : randomUUID();
    if (params.id !== undefined && !current.items.some((item) => item.id === id)) {
      return fail('PLUGIN_DRAFT_NOT_FOUND');
    }
    const items = current.items.filter((item) => item.id !== id);
    if (!remove) {
      if (items.length >= 128) {
        return fail('PLUGIN_DRAFT_LIMIT');
      }
      const previous = current.items.find((item) => item.id === id);
      const draft = draftOf(kind, id, params, inspection, previous?.createdAt);
      const duplicates = items.filter(
        (item) => 'locator' in item && 'locator' in draft && item.locator === draft.locator,
      );
      if (duplicates.length === 0) {
        items.push(draft);
      } else if (params.id !== undefined) {
        return fail('PLUGIN_SOURCE_DUPLICATE');
      }
    }
    const next: PluginDraftDocument = { schemaVersion: 1, revision: current.revision + 1, items };
    await docs.write(key, JSON.stringify(next));
    const saved = await readPluginDrafts(docs, userId, kind);
    if (saved.revision !== next.revision) {
      return fail('PLUGIN_DRAFT_SAVE_FAILED');
    }
    return saved;
  });
}

function fieldsFor(kind: Kind): readonly string[] {
  return kind === 'sources'
    ? ['id', 'locator', 'displayName', 'expectedRevision']
    : ['id', 'name', 'version', 'summary', 'candidateId', 'expectedRevision'];
}

function draftOf(
  kind: Kind,
  id: string,
  params: Record<string, unknown>,
  inspection?: PluginDraftInspection,
  createdAt = Date.now(),
): Draft {
  const times = { createdAt, updatedAt: Date.now() };
  if (kind === 'sources') {
    const source = previewPluginSource(requiredString(params, 'locator'));
    const displayName =
      typeof params.displayName === 'string' ? params.displayName.trim() : source.displayName;
    if (displayName.length === 0 || displayName.length > 200) {
      return fail('PLUGIN_SOURCE_INVALID');
    }
    return { id, ...source, displayName, ...times };
  }
  const name = requiredString(params, 'name');
  const version = requiredString(params, 'version');
  const summary = requiredString(params, 'summary');
  if (
    name.length > 200 ||
    summary.length > 10_000 ||
    !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?(?:\+[a-z0-9.-]+)?$/iu.test(version)
  ) {
    return fail('PLUGIN_DRAFT_INVALID');
  }
  if (inspection !== undefined && (name !== inspection.name || version !== inspection.version)) {
    return fail('PLUGIN_DRAFT_PACKAGE_MISMATCH');
  }
  return {
    id,
    name,
    version,
    summary,
    validation: inspection === undefined ? 'not-checked' : 'valid',
    publication: 'not-connected',
    ...times,
    ...(inspection === undefined ? {} : { inspection }),
  };
}
