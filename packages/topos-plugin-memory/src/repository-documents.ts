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
  type MemoryRecord,
  type MemoryRecordProblem,
  type MemoryHistoryScan,
  type MemoryRepositoryScan,
  type MemoryRevision,
  type MemoryRevisionOperation,
  type MemoryScope,
} from './types.js';

export const MEMORY_MANIFEST = 'manifest.json';
export const RECORDS_DIR = 'records';
export const HISTORY_DIR = 'history';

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
  return `${historyDir(dir, id)}/${String(revision)}.json`;
}

export function manifestKey(dir: DocKey): DocKey {
  return `${dir}/${MEMORY_MANIFEST}`;
}

function keySegments(key: DocKey): readonly string[] {
  return key.replaceAll('\\', '/').split('/');
}

interface RecordIdentity {
  readonly key: DocKey;
  readonly record: MemoryRecord;
}

function problemOf(scope: MemoryScope, key: DocKey, error: unknown): MemoryRecordProblem {
  const failure =
    error instanceof MemoryError
      ? error
      : new MemoryError('corrupt-record', `记忆文档 ${key} 读取失败。`, { cause: error });
  return {
    scope,
    key: key.split('/').at(-1) ?? key,
    code: failure.code === 'unsupported-version' ? failure.code : 'corrupt-record',
    message: failure.message,
  };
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
      problems.push(problemOf(scope, key, error));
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
): Promise<MemoryRecord | undefined> {
  const expectedKey = recordKey(dir, id);
  const raw = await docs.read(expectedKey);
  if (raw === null) {
    return undefined;
  }
  try {
    const record = parseRecordDocument(raw, expectedKey);
    if (record.id !== id || record.scope !== scope) {
      throw new MemoryError(
        'corrupt-record',
        `规范记忆文档 ${expectedKey} 的标识或作用域与路径不一致。`,
      );
    }
    return record;
  } catch (error) {
    problems.push(problemOf(scope, expectedKey, error));
    return undefined;
  }
}

/** 只接受按稳定标识计算出的规范文档；旁路副本会被隔离为问题而不是参与检索。 */
export async function scanMemoryRecords(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
): Promise<MemoryRepositoryScan> {
  const { candidates, problems } = await collectRecordCandidates(docs, dir, scope);
  const records: MemoryRecord[] = [];
  for (const [id, identities] of candidates) {
    const canonical = await canonicalRecordOf(docs, dir, scope, id, problems);
    if (canonical === undefined) {
      problems.push({
        scope,
        key: memoryStorageKey(id),
        code: 'corrupt-record',
        message: `记忆标识 ${id} 没有规范活动文档；旁路副本已隔离。`,
      });
      continue;
    }
    if (identities.length > 1) {
      problems.push({
        scope,
        key: memoryStorageKey(id),
        code: 'corrupt-record',
        message: `记忆标识 ${id} 存在多个活动文档；旁路副本已隔离。`,
      });
    }
    records.push(canonical);
  }
  return {
    records: records.sort((a, b) => a.id.localeCompare(b.id)),
    problems,
  };
}

export async function readMemoryRecords(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
): Promise<MemoryRecord[]> {
  const scan = await scanMemoryRecords(docs, dir, scope);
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

export async function readCanonicalHistory(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
  id: string,
): Promise<readonly MemoryRevision[]> {
  return (await scanCanonicalHistory(docs, dir, scope, id)).revisions;
}

/** 历史与活动记录使用同一条逐项隔离纪律：一份坏修订不能堵住整条审计链。 */
export async function scanCanonicalHistory(
  docs: MemoryDocumentStore,
  dir: DocKey,
  scope: MemoryScope,
  id: string,
): Promise<MemoryHistoryScan> {
  const numbers = new Set<number>();
  for (const key of await docs.list(historyDir(dir, id))) {
    const match = /^(\d+)\.json$/u.exec(keySegments(key).at(-1) ?? '');
    if (match !== null) {
      numbers.add(Number(match[1]));
    }
  }
  const revisions: MemoryRevision[] = [];
  const problems: MemoryRecordProblem[] = [];
  for (const revisionNumber of [...numbers].sort((a, b) => a - b)) {
    const key = historyKey(dir, id, revisionNumber);
    const raw = await docs.read(key);
    if (raw === null) {
      continue;
    }
    try {
      const revision = parseRevisionDocument(raw, key);
      assertRevisionIdentity(revision, scope, id, revisionNumber, key);
      revisions.push(revision);
    } catch (error) {
      problems.push(problemOf(scope, key, error));
    }
  }
  return { revisions, problems };
}

/** 删除活动头之后的修订键；这些文件只可能来自“先写历史、后写活动头”之间的中断。 */
export async function removeHistoryAfter(
  docs: MemoryDocumentStore,
  dir: DocKey,
  id: string,
  committedRevision: number,
): Promise<void> {
  for (const key of await docs.list(historyDir(dir, id))) {
    const match = /^(\d+)\.json$/u.exec(keySegments(key).at(-1) ?? '');
    if (match !== null && Number(match[1]) > committedRevision) {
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
  record: MemoryRecord,
): Promise<void> {
  const revision: MemoryRevision = { operation, record, at: record.updatedAt };
  await docs.write(historyKey(dir, record.id, record.revision), revisionDocument(revision));
}
