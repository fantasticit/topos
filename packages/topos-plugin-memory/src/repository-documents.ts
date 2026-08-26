import type { DocKey } from '@topos/core';

import {
  parseManifest,
  parseRecordDocument,
  parseRevisionDocument,
  revisionDocument,
  type MemoryManifest,
} from './repository-format.js';
import { memoryStorageKey } from './storage-key.js';
import {
  MemoryError,
  type MemoryRecordProblem,
  type MemoryRecordV2,
  type MemoryRepositoryScan,
  type MemoryRevision,
  type MemoryRevisionOperation,
  type MemoryScope,
} from './types.js';

export const MEMORY_V2_MANIFEST = 'v2/manifest.json';
export const RECORDS_DIR = 'v2/records';
export const HISTORY_DIR = 'v2/history';

export interface MemoryDocumentStore {
  read(key: DocKey): Promise<string | null>;
  write(key: DocKey, contents: string): Promise<void>;
  delete(key: DocKey): Promise<boolean>;
  list(prefix?: DocKey): Promise<readonly DocKey[]>;
}

export function recordKey(dir: DocKey, id: string): DocKey {
  return `${dir}/${RECORDS_DIR}/${memoryStorageKey(id)}.json`;
}

export function historyDir(dir: DocKey, id: string): DocKey {
  return `${dir}/${HISTORY_DIR}/${memoryStorageKey(id)}`;
}

export function historyKey(dir: DocKey, id: string, revision: number): DocKey {
  return `${historyDir(dir, id)}/${revision}.json`;
}

function keySegments(key: DocKey): readonly string[] {
  return key.replaceAll('\\', '/').split('/');
}

/**
 * 本地 DocStore 会把绝对前缀归一为相对枚举键，不能直接与写入键比较。已知规范文档
 * 已经存在时，命名空间中层级最浅且文件名匹配的那一项才是直接子项；嵌套备份即使
 * 复刻完整后缀，层级也更深。
 */
export function directChildNamedKey(
  listed: readonly DocKey[],
  fileName: string,
): DocKey | undefined {
  if (listed.length === 0) {
    return undefined;
  }
  const depth = Math.min(...listed.map((key) => keySegments(key).length));
  return listed.find((key) => {
    const segments = keySegments(key);
    return segments.length === depth && segments.at(-1) === fileName;
  });
}

export function manifestKey(dir: DocKey): DocKey {
  return `${dir}/${MEMORY_V2_MANIFEST}`;
}

/** manifest 尚未提交时 V1 仍是唯一真相；重试必须先丢弃上次留下的全部派生物化。 */
export async function clearUncommittedV2(docs: MemoryDocumentStore, dir: DocKey): Promise<void> {
  const keys = [
    ...(await docs.list(`${dir}/${RECORDS_DIR}`)),
    ...(await docs.list(`${dir}/${HISTORY_DIR}`)),
  ];
  for (const key of keys) {
    await docs.delete(key);
  }
}

export async function digestOf(records: readonly MemoryRecordV2[]): Promise<string> {
  const canonical = [...records].sort((a, b) => a.id.localeCompare(b.id));
  const bytes = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(canonical)),
  );
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface RecordIdentity {
  readonly key: DocKey;
  readonly record: MemoryRecordV2;
}

async function collectRecordCandidates(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
): Promise<{
  readonly candidates: ReadonlyMap<string, readonly RecordIdentity[]>;
  readonly problems: MemoryRecordProblem[];
}> {
  const candidates = new Map<string, RecordIdentity[]>();
  const problems: MemoryRecordProblem[] = [];
  for (const key of await docs.list(`${dir}/${RECORDS_DIR}`)) {
    if (!key.endsWith('.json')) {
      continue;
    }
    const raw = await docs.read(key);
    if (raw === null) {
      continue;
    }
    try {
      const record = parseRecordDocument(raw, key);
      if (record.scope !== scope) {
        throw new MemoryError(
          'corrupt-record',
          `记忆文档 ${key} 声明作用域 ${record.scope}，与所在的 ${scope} 仓储不一致。`,
        );
      }
      const identities = candidates.get(record.id) ?? [];
      identities.push({ key, record });
      candidates.set(record.id, identities);
    } catch (error) {
      const failure =
        error instanceof MemoryError
          ? error
          : new MemoryError('corrupt-record', `记忆文档 ${key} 读取失败。`, { cause: error });
      problems.push({
        scope,
        key: key.split('/').at(-1) ?? key,
        code: failure.code === 'unsupported-version' ? failure.code : 'corrupt-record',
        message: failure.message,
      });
    }
  }
  return { candidates, problems };
}

async function canonicalRecordOf(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
  id: string,
  problems: MemoryRecordProblem[],
): Promise<{ readonly invalid: boolean; readonly record?: MemoryRecordV2 }> {
  const expectedKey = recordKey(dir, id);
  const raw = await docs.read(expectedKey);
  if (raw === null) {
    return { invalid: false };
  }
  try {
    const record = parseRecordDocument(raw, expectedKey);
    if (record.id !== id || record.scope !== scope) {
      throw new MemoryError(
        'corrupt-record',
        `规范记忆文档 ${expectedKey} 的标识或作用域与路径不一致。`,
      );
    }
    return { invalid: false, record };
  } catch (error) {
    const failure =
      error instanceof MemoryError
        ? error
        : new MemoryError('corrupt-record', `规范记忆文档 ${expectedKey} 读取失败。`, {
            cause: error,
          });
    problems.push({
      scope,
      key: memoryStorageKey(id),
      code: failure.code === 'unsupported-version' ? failure.code : 'corrupt-record',
      message: failure.message,
    });
    return { invalid: true };
  }
}

export async function scanV2Records(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
  options: {
    readonly allowNonCanonical?: boolean;
    readonly tolerateCanonicalDuplicates?: boolean;
  } = {},
): Promise<MemoryRepositoryScan> {
  const { candidates, problems } = await collectRecordCandidates(docs, dir, scope);
  const records: MemoryRecordV2[] = [];
  for (const [id, identities] of candidates) {
    const canonical = await canonicalRecordOf(docs, dir, scope, id, problems);
    if (canonical.record !== undefined) {
      if (identities.length > 1 && options.tolerateCanonicalDuplicates !== true) {
        problems.push({
          scope,
          key: memoryStorageKey(id),
          code: 'corrupt-record',
          message: `记忆标识 ${id} 存在多个活动文档；非规范副本已隔离。`,
        });
      }
      records.push(canonical.record);
      continue;
    }
    if (!canonical.invalid && identities.length === 1 && options.allowNonCanonical === true) {
      records.push(identities[0]!.record);
      continue;
    }
    problems.push({
      scope,
      key: memoryStorageKey(id),
      code: 'corrupt-record',
      message: `记忆标识 ${id} 存在多个活动文档；非规范副本已隔离。`,
    });
  }
  return {
    records: records.sort((a, b) => a.id.localeCompare(b.id)),
    problems,
  };
}

export async function readV2Records(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
  options: {
    readonly allowNonCanonical?: boolean;
    readonly tolerateCanonicalDuplicates?: boolean;
  } = {},
): Promise<MemoryRecordV2[]> {
  const scan = await scanV2Records(docs, dir, scope, options);
  const first = scan.problems[0];
  if (first !== undefined) {
    throw new MemoryError(first.code, first.message);
  }
  return [...scan.records];
}

function assertRevisionIdentity(
  revision: MemoryRevision,
  scope: MemoryScope,
  id: string,
  expectedRevision: number,
  key: DocKey,
): void {
  if (
    revision.record.scope !== scope ||
    revision.record.id !== id ||
    revision.record.revision !== expectedRevision
  ) {
    throw new MemoryError('corrupt-record', `记忆修订 ${key} 的标识、作用域或版本与路径不一致。`);
  }
}

/** 当前格式的审计链只从精确计算出的规范键读取；递归枚举只负责发现可能的修订号。 */
export async function readCanonicalHistory(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
  id: string,
): Promise<readonly MemoryRevision[]> {
  const numbers = new Set<number>();
  for (const key of await docs.list(historyDir(dir, id))) {
    const match = /^(\d+)\.json$/u.exec(keySegments(key).at(-1) ?? '');
    if (match !== null) {
      numbers.add(Number(match[1]));
    }
  }
  const revisions: MemoryRevision[] = [];
  for (const revisionNumber of [...numbers].sort((a, b) => a - b)) {
    const key = historyKey(dir, id, revisionNumber);
    const raw = await docs.read(key);
    if (raw === null) {
      continue;
    }
    const revision = parseRevisionDocument(raw, key);
    assertRevisionIdentity(revision, scope, id, revisionNumber, key);
    revisions.push(revision);
  }
  return revisions;
}

/** 旧 V2 允许非规范修订名；规范修订存在时始终胜出，以便清理中断后安全重试。 */
export async function readLegacyV2Revisions(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
): Promise<readonly MemoryRevision[]> {
  const candidates = new Map<string, MemoryRevision[]>();
  for (const key of await docs.list(`${dir}/${HISTORY_DIR}`)) {
    const raw = await docs.read(key);
    if (raw === null) {
      continue;
    }
    const revision = parseRevisionDocument(raw, key);
    if (revision.record.scope !== scope) {
      throw new MemoryError('corrupt-record', `记忆修订 ${key} 的作用域与所在仓储不一致。`);
    }
    const identity = `${memoryStorageKey(revision.record.id)}/${revision.record.revision}`;
    const values = candidates.get(identity) ?? [];
    values.push(revision);
    candidates.set(identity, values);
  }
  const revisions: MemoryRevision[] = [];
  for (const values of candidates.values()) {
    const sample = values[0]!;
    const key = historyKey(dir, sample.record.id, sample.record.revision);
    const canonicalRaw = await docs.read(key);
    if (canonicalRaw !== null) {
      const canonical = parseRevisionDocument(canonicalRaw, key);
      assertRevisionIdentity(canonical, scope, sample.record.id, sample.record.revision, key);
      revisions.push(canonical);
    } else if (values.length === 1) {
      revisions.push(sample);
    } else {
      throw new MemoryError(
        'corrupt-record',
        `记忆 ${sample.record.id} 的第 ${sample.record.revision} 次修订存在多个非规范副本。`,
      );
    }
  }
  return revisions;
}

export async function removeRecordAliases(
  docs: MemoryDocumentStore,
  dir: DocKey,
  record: MemoryRecordV2,
): Promise<void> {
  const listed = await docs.list(`${dir}/${RECORDS_DIR}`);
  const canonical = directChildNamedKey(listed, `${memoryStorageKey(record.id)}.json`);
  if (canonical === undefined) {
    throw new MemoryError('corrupt-record', `规范记忆文档 ${record.id} 写入后无法枚举。`);
  }
  for (const key of listed) {
    if (key === canonical || !key.endsWith('.json')) {
      continue;
    }
    const raw = await docs.read(key);
    if (raw !== null && parseRecordDocument(raw, key).id === record.id) {
      await docs.delete(key);
    }
  }
}

export async function removeRevisionAliases(
  docs: MemoryDocumentStore,
  dir: DocKey,
  revision: MemoryRevision,
): Promise<void> {
  const listed = await docs.list(historyDir(dir, revision.record.id));
  const canonical = directChildNamedKey(listed, `${revision.record.revision}.json`);
  if (canonical === undefined) {
    throw new MemoryError(
      'corrupt-record',
      `记忆 ${revision.record.id} 的规范修订 ${revision.record.revision} 写入后无法枚举。`,
    );
  }
  for (const key of listed) {
    if (key === canonical || !key.endsWith('.json')) {
      continue;
    }
    const raw = await docs.read(key);
    if (raw === null) {
      continue;
    }
    const candidate = parseRevisionDocument(raw, key);
    if (
      candidate.record.id === revision.record.id &&
      candidate.record.revision === revision.record.revision
    ) {
      await docs.delete(key);
    }
  }
}

export async function manifestOf(
  docs: MemoryDocumentStore,
  dir: DocKey,
): Promise<MemoryManifest | null> {
  const key = manifestKey(dir);
  const raw = await docs.read(key);
  return raw === null ? null : parseManifest(raw, key);
}

export async function writeRevision(
  docs: MemoryDocumentStore,
  dir: DocKey,
  operation: MemoryRevisionOperation,
  record: MemoryRecordV2,
): Promise<void> {
  const revision: MemoryRevision = { operation, record, at: record.updatedAt };
  await docs.write(historyKey(dir, record.id, record.revision), revisionDocument(revision));
}
