import type { DocKey } from '@topos/core';

import {
  MEMORY_RECALL_POLICIES,
  MEMORY_SCOPES,
  MEMORY_SOURCES,
  MemoryError,
  type MemoryExtensions,
  type MemoryProvenance,
  type MemoryRecordV2,
  type MemoryRevision,
} from './types.js';

export const MEMORY_STORAGE_FORMAT_VERSION = 2;
export const MEMORY_STORAGE_READER_VERSION = 2;
export const MEMORY_RECORD_SCHEMA_VERSION = 2;

export interface MemoryManifest {
  readonly formatVersion: number;
  readonly minReaderVersion: number;
  readonly recordSchemaVersion: number;
  readonly generation: string;
  readonly migratedAt: number;
  readonly migration?: {
    readonly source: 'v1-jsonl' | 'legacy-v2';
    readonly count: number;
    readonly digest: string;
  };
}

function corrupt(key: DocKey, reason: string, cause?: unknown): MemoryError {
  return new MemoryError('corrupt-record', `记忆文档 ${key} ${reason}。`, { cause });
}

function unsupported(key: DocKey, reason: string): MemoryError {
  return new MemoryError('unsupported-version', `记忆文档 ${key} ${reason}；请升级 Topos。`);
}

export function readObject(raw: string, key: DocKey): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    throw corrupt(key, '不是 JSON 对象');
  } catch (cause) {
    if (cause instanceof MemoryError) {
      throw cause;
    }
    throw corrupt(key, '不是合法 JSON', cause);
  }
}

function requiredString(value: unknown, field: string, key: DocKey): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw corrupt(key, `缺少有效的 ${field}`);
  }
  return value;
}

function requiredNumber(value: unknown, field: string, key: DocKey): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw corrupt(key, `缺少有效的 ${field}`);
  }
  return value;
}

function enumOf<T extends string>(
  value: unknown,
  values: readonly T[],
  field: string,
  key: DocKey,
): T {
  if (typeof value !== 'string' || !values.includes(value as T)) {
    throw corrupt(key, `缺少有效的 ${field}`);
  }
  return value as T;
}

function objectOf(value: unknown, field: string, key: DocKey): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw corrupt(key, `包含无效的 ${field}`);
  }
  return value as Readonly<Record<string, unknown>>;
}

function schemaVersionOf(value: Record<string, unknown>, key: DocKey): number {
  const version = value.schemaVersion ?? 1;
  if (!Number.isInteger(version) || (version as number) < 1) {
    throw corrupt(key, '包含无效的 schemaVersion');
  }
  if ((version as number) > MEMORY_RECORD_SCHEMA_VERSION) {
    throw unsupported(key, `要求记录读取版本 ${String(version)}`);
  }
  return version as number;
}

const RECORD_MIGRATIONS: Readonly<
  Record<number, (value: Record<string, unknown>) => Record<string, unknown>>
> = {
  1: (value) => ({ ...value, schemaVersion: 2, extensions: value.extensions ?? {} }),
};

function currentRecordObject(value: Record<string, unknown>, key: DocKey): Record<string, unknown> {
  let current = value;
  let version = schemaVersionOf(current, key);
  while (version < MEMORY_RECORD_SCHEMA_VERSION) {
    const migrate = RECORD_MIGRATIONS[version];
    if (migrate === undefined) {
      throw unsupported(key, `没有从记录版本 ${version} 开始的迁移路径`);
    }
    current = migrate(current);
    version = schemaVersionOf(current, key);
  }
  return current;
}

function recordOf(value: Record<string, unknown>, key: DocKey): MemoryRecordV2 {
  const revision = requiredNumber(value.revision, 'revision', key);
  if (!Number.isInteger(revision) || revision < 1) {
    throw corrupt(key, '包含无效的 revision');
  }
  const tags = value.tags;
  if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string' || tag.trim() === '')) {
    throw corrupt(key, '缺少有效的 tags');
  }
  const provenance = value.provenance;
  const extensions = objectOf(value.extensions, 'extensions', key) as MemoryExtensions;
  return {
    id: requiredString(value.id, 'id', key),
    revision,
    scope: enumOf(value.scope, MEMORY_SCOPES, 'scope', key),
    recall: enumOf(value.recall, MEMORY_RECALL_POLICIES, 'recall', key),
    text: requiredString(value.text, 'text', key),
    tags: tags as readonly string[],
    source: enumOf(value.source, MEMORY_SOURCES, 'source', key),
    createdAt: requiredNumber(value.createdAt, 'createdAt', key),
    updatedAt: requiredNumber(value.updatedAt, 'updatedAt', key),
    ...(provenance === undefined
      ? {}
      : { provenance: objectOf(provenance, 'provenance', key) as MemoryProvenance }),
    ...(Object.keys(extensions).length === 0 ? {} : { extensions }),
  };
}

export function parseRecordDocument(raw: string, key: DocKey): MemoryRecordV2 {
  return recordOf(currentRecordObject(readObject(raw, key), key), key);
}

export function parseRevisionDocument(raw: string, key: DocKey): MemoryRevision {
  const value = currentRecordObject(readObject(raw, key), key);
  const nested = objectOf(value.record, 'record', key);
  return {
    operation: enumOf(value.operation, ['add', 'update', 'remove'], 'operation', key),
    record: recordOf(
      {
        ...nested,
        schemaVersion: MEMORY_RECORD_SCHEMA_VERSION,
        extensions: nested.extensions ?? {},
      },
      key,
    ),
    at: requiredNumber(value.at, 'at', key),
  };
}

export function recordDocument(record: MemoryRecordV2): string {
  return json({
    schemaVersion: MEMORY_RECORD_SCHEMA_VERSION,
    ...record,
    extensions: record.extensions ?? {},
  });
}

export function revisionDocument(revision: MemoryRevision): string {
  return json({ schemaVersion: MEMORY_RECORD_SCHEMA_VERSION, ...revision });
}

export function parseManifest(raw: string, key: DocKey): MemoryManifest {
  const value = readObject(raw, key);
  if (value.version === 2 && value.formatVersion === undefined) {
    return {
      formatVersion: 2,
      minReaderVersion: 1,
      recordSchemaVersion: 1,
      generation: 'legacy-v2',
      migratedAt: typeof value.migratedAt === 'number' ? value.migratedAt : 0,
    };
  }
  const formatVersion = requiredNumber(value.formatVersion, 'formatVersion', key);
  const minReaderVersion = requiredNumber(value.minReaderVersion, 'minReaderVersion', key);
  const recordSchemaVersion = requiredNumber(value.recordSchemaVersion, 'recordSchemaVersion', key);
  if (minReaderVersion > MEMORY_STORAGE_READER_VERSION) {
    throw unsupported(key, `要求读取版本 ${minReaderVersion}`);
  }
  if (formatVersion !== MEMORY_STORAGE_FORMAT_VERSION) {
    throw unsupported(key, `使用存储格式 ${formatVersion}`);
  }
  if (recordSchemaVersion > MEMORY_RECORD_SCHEMA_VERSION) {
    throw unsupported(key, `要求记录版本 ${recordSchemaVersion}`);
  }
  const migration =
    value.migration === undefined
      ? undefined
      : (objectOf(value.migration, 'migration', key) as MemoryManifest['migration']);
  return {
    formatVersion,
    minReaderVersion,
    recordSchemaVersion,
    generation: requiredString(value.generation, 'generation', key),
    migratedAt: typeof value.migratedAt === 'number' ? value.migratedAt : 0,
    ...(migration === undefined ? {} : { migration }),
  };
}

export function manifestDocument(manifest: MemoryManifest): string {
  return json(manifest);
}

export function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
