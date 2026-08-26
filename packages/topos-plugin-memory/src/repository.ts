import type { DocKey, DocStore } from '@topos/core';

import { createMemoryStore } from './store.js';
import {
  MEMORY_RECORD_SCHEMA_VERSION,
  MEMORY_STORAGE_FORMAT_VERSION,
  MEMORY_STORAGE_READER_VERSION,
  manifestDocument,
  parseRecordDocument,
  recordDocument,
  revisionDocument,
  type MemoryManifest,
} from './repository-format.js';
import {
  MEMORY_V2_MANIFEST,
  clearUncommittedV2,
  digestOf,
  historyKey,
  manifestKey,
  manifestOf,
  readCanonicalHistory,
  readLegacyV2Revisions,
  readV2Records,
  recordKey,
  removeRecordAliases,
  removeRevisionAliases,
  scanV2Records,
  writeRevision,
} from './repository-documents.js';
import {
  MemoryError,
  type MemoryCreateInput,
  type MemoryRecord,
  type MemoryRecordV2,
  type MemoryRemoveMetadata,
  type MemoryRepository,
  type MemoryRepositoryScan,
  type MemoryRevision,
  type MemoryScope,
  type MemoryUpdateInput,
} from './types.js';

export { MEMORY_V2_MANIFEST };

export type MemoryRepositoryDocStore = Pick<DocStore, 'read' | 'write' | 'delete' | 'list'>;

/** 长期作用域写事务的宿主协调口；Node 组合根可提供跨进程文件锁实现。 */
export interface MemoryMutationCoordinator {
  runExclusive<T>(key: string, task: () => Promise<T>): Promise<T>;
}

export interface MemoryRepositoryOptions {
  readonly docs: MemoryRepositoryDocStore;
  readonly workspaceId: string;
  readonly userMemoryDir: DocKey;
  readonly workspaceMemoryDir: DocKey;
  readonly now?: (() => number) | undefined;
  readonly newId?: (() => string) | undefined;
  readonly coordinator?: MemoryMutationCoordinator | undefined;
  /** 同一会话的不同运行共享这一只桶。 */
  readonly sessionRecords?: MemoryRecordV2[] | undefined;
  /** 每个 RunContext 必须得到独立的一只桶。 */
  readonly runRecords?: MemoryRecordV2[] | undefined;
  readonly sessionHistory?: Map<string, MemoryRevision[]> | undefined;
  readonly runHistory?: Map<string, MemoryRevision[]> | undefined;
}

function invalid(reason: string): MemoryError {
  return new MemoryError('invalid-input', `记忆写入被拒：${reason}。`);
}

function normalizeLegacy(record: MemoryRecord): MemoryRecordV2 {
  const at = record.at ?? 0;
  return {
    id: record.id,
    revision: 1,
    scope: record.scope,
    recall: 'relevant',
    text: record.text,
    tags: [...(record.tags ?? [])],
    source: record.source === 'model' ? 'model' : 'user',
    createdAt: at,
    updatedAt: at,
  };
}

type SerialQueue = <T>(task: () => Promise<T>) => Promise<T>;
const queues = new WeakMap<object, Map<DocKey, SerialQueue>>();

function queueFor(docs: object, dir: DocKey): SerialQueue {
  let byDir = queues.get(docs);
  if (byDir === undefined) {
    byDir = new Map();
    queues.set(docs, byDir);
  }
  let queue = byDir.get(dir);
  if (queue === undefined) {
    let tail: Promise<unknown> = Promise.resolve();
    queue = <T>(task: () => Promise<T>): Promise<T> => {
      const next = tail.then(task, task);
      tail = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    };
    byDir.set(dir, queue);
  }
  return queue;
}

function runMutation<T>(
  options: MemoryRepositoryOptions,
  dir: DocKey,
  task: () => Promise<T>,
): Promise<T> {
  return queueFor(
    options.docs,
    dir,
  )(() =>
    options.coordinator === undefined ? task() : options.coordinator.runExclusive(dir, task),
  );
}

function resolveDir(
  options: MemoryRepositoryOptions,
  scope: MemoryScope,
  workspaceId?: string,
): DocKey | undefined {
  if (scope === 'user') {
    return options.userMemoryDir;
  }
  if (workspaceId !== undefined && workspaceId !== options.workspaceId) {
    throw new MemoryError(
      'scope-forbidden',
      `本会话在工作区 ${options.workspaceId}，不能读取工作区 ${workspaceId} 的记忆。`,
    );
  }
  return scope === 'workspace' ? options.workspaceMemoryDir : undefined;
}

function idFactory(now: () => number, supplied?: () => string): () => string {
  if (supplied !== undefined) {
    return supplied;
  }
  const salt = Math.random().toString(36).slice(2, 8);
  let sequence = 0;
  return () => `mem-${now().toString(36)}-${salt}-${(sequence += 1).toString(36)}`;
}

function validateInput(input: MemoryCreateInput): void {
  if (input.text.trim() === '') {
    throw invalid('text 必须是非空字符串');
  }
  if (input.id !== undefined && input.id.trim() === '') {
    throw invalid('id 必须是非空字符串');
  }
  if (input.tags?.some((tag) => tag.trim() === '')) {
    throw invalid('tags 只能包含非空字符串');
  }
  if (input.extensions !== undefined) {
    const keys = Object.keys(input.extensions);
    if (keys.some((key) => key.trim() === '' || !key.includes('.'))) {
      throw invalid('extensions 的键必须是非空命名空间');
    }
  }
}

function buildRecord(input: MemoryCreateInput, id: string, at: number): MemoryRecordV2 {
  return {
    id,
    revision: 1,
    scope: input.scope,
    recall: input.recall ?? 'relevant',
    text: input.text,
    tags: [...(input.tags ?? [])],
    source: input.source ?? 'model',
    createdAt: at,
    updatedAt: at,
    ...(input.provenance === undefined ? {} : { provenance: input.provenance }),
    ...(input.extensions === undefined ? {} : { extensions: input.extensions }),
  };
}

function nextRecord(current: MemoryRecordV2, input: MemoryUpdateInput, at: number): MemoryRecordV2 {
  return {
    ...current,
    revision: current.revision + 1,
    recall: input.recall ?? current.recall,
    text: input.text ?? current.text,
    tags: input.tags === undefined ? current.tags : [...input.tags],
    source: input.source ?? current.source,
    updatedAt: at,
    ...(input.provenance === undefined ? {} : { provenance: input.provenance }),
    ...(input.extensions === undefined ? {} : { extensions: input.extensions }),
  };
}

function assertRevision(current: MemoryRecordV2, expected: number): void {
  if (current.revision !== expected) {
    throw new MemoryError(
      'revision-conflict',
      `记忆 ${current.id} 当前修订为 ${current.revision}，请求基于修订 ${expected}；请重新读取。`,
    );
  }
}

class LocalMemoryRepository implements MemoryRepository {
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly legacy: ReturnType<typeof createMemoryStore>;
  private readonly ephemeral: Record<'session' | 'run', MemoryRecordV2[]>;
  private readonly histories: Record<'session' | 'run', Map<string, MemoryRevision[]>>;

  constructor(private readonly options: MemoryRepositoryOptions) {
    this.now = options.now ?? (() => Date.now());
    this.newId = idFactory(this.now, options.newId);
    this.legacy = createMemoryStore({ ...options, docs: options.docs });
    this.ephemeral = {
      session: options.sessionRecords ?? [],
      run: options.runRecords ?? [],
    };
    this.histories = {
      session: options.sessionHistory ?? new Map(),
      run: options.runHistory ?? new Map(),
    };
  }

  private async ensureV2(scope: MemoryScope, dir: DocKey): Promise<void> {
    const existing = await manifestOf(this.options.docs, dir);
    if (
      existing !== null &&
      existing.minReaderVersion === MEMORY_STORAGE_READER_VERSION &&
      existing.recordSchemaVersion === MEMORY_RECORD_SCHEMA_VERSION
    ) {
      return;
    }
    if (existing !== null) {
      await this.upgradeV2(scope, dir);
      return;
    }
    const records = (await this.legacy.list(scope)).map(normalizeLegacy);
    await clearUncommittedV2(this.options.docs, dir);
    for (const record of records) {
      await writeRevision(this.options.docs, dir, 'add', record);
      await this.options.docs.write(recordKey(dir, record.id), recordDocument(record));
    }
    const materialized = await readV2Records(this.options.docs, dir, scope);
    const expectedDigest = await digestOf(records);
    if (
      materialized.length !== records.length ||
      (await digestOf(materialized)) !== expectedDigest
    ) {
      throw new MemoryError('corrupt-record', `记忆 V1 迁移校验失败：${dir}。`);
    }
    const manifest: MemoryManifest = {
      formatVersion: MEMORY_STORAGE_FORMAT_VERSION,
      minReaderVersion: MEMORY_STORAGE_READER_VERSION,
      recordSchemaVersion: MEMORY_RECORD_SCHEMA_VERSION,
      generation: `v1-${expectedDigest.slice(0, 16)}`,
      migratedAt: this.now(),
      migration: { source: 'v1-jsonl', count: records.length, digest: expectedDigest },
    };
    await this.options.docs.write(manifestKey(dir), manifestDocument(manifest));
  }

  private async upgradeV2(scope: MemoryScope, dir: DocKey): Promise<void> {
    const records = await readV2Records(this.options.docs, dir, scope, {
      allowNonCanonical: true,
      tolerateCanonicalDuplicates: true,
    });
    for (const record of records) {
      const target = recordKey(dir, record.id);
      await this.options.docs.write(target, recordDocument(record));
      await removeRecordAliases(this.options.docs, dir, record);
    }
    for (const revision of await readLegacyV2Revisions(this.options.docs, dir, scope)) {
      const target = historyKey(dir, revision.record.id, revision.record.revision);
      await this.options.docs.write(target, revisionDocument(revision));
      await removeRevisionAliases(this.options.docs, dir, revision);
    }
    const digest = await digestOf(records);
    const manifest: MemoryManifest = {
      formatVersion: MEMORY_STORAGE_FORMAT_VERSION,
      minReaderVersion: MEMORY_STORAGE_READER_VERSION,
      recordSchemaVersion: MEMORY_RECORD_SCHEMA_VERSION,
      generation: `v2-${digest.slice(0, 16)}`,
      migratedAt: this.now(),
      migration: { source: 'legacy-v2', count: records.length, digest },
    };
    await this.options.docs.write(manifestKey(dir), manifestDocument(manifest));
  }

  async get(scope: MemoryScope, id: string, workspaceId?: string): Promise<MemoryRecordV2 | null> {
    const dir = resolveDir(this.options, scope, workspaceId);
    if (dir === undefined) {
      return this.ephemeral[scope as 'session' | 'run'].find((record) => record.id === id) ?? null;
    }
    const manifest = await manifestOf(this.options.docs, dir);
    if (manifest === null) {
      const legacy = (await this.legacy.list(scope, workspaceId)).find(
        (record) => record.id === id,
      );
      return legacy === undefined ? null : normalizeLegacy(legacy);
    }
    const raw = await this.options.docs.read(recordKey(dir, id));
    if (raw !== null) {
      const record = parseRecordDocument(raw, recordKey(dir, id));
      return record.scope === scope && record.id === id ? record : null;
    }
    if (manifest.generation !== 'legacy-v2') {
      return null;
    }
    const scan = await scanV2Records(this.options.docs, dir, scope, {
      allowNonCanonical: true,
    });
    return scan.records.find((record) => record.id === id) ?? null;
  }

  async list(scope: MemoryScope, workspaceId?: string): Promise<MemoryRecordV2[]> {
    const scan = await this.scan(scope, workspaceId);
    const first = scan.problems[0];
    if (first !== undefined) {
      throw new MemoryError(first.code, first.message);
    }
    return [...scan.records];
  }

  async scan(scope: MemoryScope, workspaceId?: string): Promise<MemoryRepositoryScan> {
    const dir = resolveDir(this.options, scope, workspaceId);
    if (dir === undefined) {
      return {
        records: this.ephemeral[scope as 'session' | 'run'].map((record) => ({ ...record })),
        problems: [],
      };
    }
    const manifest = await manifestOf(this.options.docs, dir);
    if (manifest !== null) {
      return scanV2Records(this.options.docs, dir, scope, {
        allowNonCanonical: manifest.generation === 'legacy-v2',
      });
    }
    return {
      records: (await this.legacy.list(scope, workspaceId)).map(normalizeLegacy),
      problems: [],
    };
  }

  async create(input: MemoryCreateInput): Promise<MemoryRecordV2> {
    validateInput(input);
    const at = this.now();
    const record = buildRecord(input, input.id ?? this.newId(), at);
    const dir = resolveDir(this.options, input.scope);
    if (dir === undefined) {
      const transient = input.scope as 'session' | 'run';
      return queueFor(
        this.ephemeral[transient],
        transient,
      )(async () => {
        if (this.ephemeral[transient].some((item) => item.id === record.id)) {
          throw invalid(`标识 ${record.id} 已存在`);
        }
        this.ephemeral[transient].push(record);
        this.histories[transient].set(record.id, [{ operation: 'add', record, at }]);
        return record;
      });
    }
    return runMutation(this.options, dir, async () => {
      await this.ensureV2(input.scope, dir);
      if ((await this.options.docs.read(recordKey(dir, record.id))) !== null) {
        throw invalid(`标识 ${record.id} 已存在`);
      }
      await writeRevision(this.options.docs, dir, 'add', record);
      await this.options.docs.write(recordKey(dir, record.id), recordDocument(record));
      return record;
    });
  }

  async update(
    scope: MemoryScope,
    id: string,
    input: MemoryUpdateInput,
  ): Promise<MemoryRecordV2 | null> {
    const dir = resolveDir(this.options, scope);
    const apply = (): Promise<MemoryRecordV2 | null> => this.applyUpdate(scope, id, input, dir);
    if (dir === undefined) {
      const transient = scope as 'session' | 'run';
      return queueFor(this.ephemeral[transient], transient)(apply);
    }
    return runMutation(this.options, dir, async () => {
      await this.ensureV2(scope, dir);
      return apply();
    });
  }

  private async applyUpdate(
    scope: MemoryScope,
    id: string,
    input: MemoryUpdateInput,
    dir: DocKey | undefined,
  ): Promise<MemoryRecordV2 | null> {
    const current = (await this.list(scope)).find((record) => record.id === id);
    if (current === undefined) {
      return null;
    }
    assertRevision(current, input.expectedRevision);
    const updated = nextRecord(current, input, this.now());
    validateInput(updated);
    if (dir === undefined) {
      const transient = scope as 'session' | 'run';
      const at = this.ephemeral[transient].findIndex((record) => record.id === id);
      this.ephemeral[transient][at] = updated;
      this.histories[transient]
        .get(id)
        ?.push({ operation: 'update', record: updated, at: updated.updatedAt });
    } else {
      await writeRevision(this.options.docs, dir, 'update', updated);
      await this.options.docs.write(recordKey(dir, id), recordDocument(updated));
    }
    return updated;
  }

  async remove(
    scope: MemoryScope,
    id: string,
    expectedRevision: number,
    workspaceId?: string,
    metadata?: MemoryRemoveMetadata,
  ): Promise<boolean> {
    const dir = resolveDir(this.options, scope, workspaceId);
    const apply = (): Promise<boolean> =>
      this.applyRemove(scope, id, expectedRevision, workspaceId, dir, metadata);
    if (dir === undefined) {
      const transient = scope as 'session' | 'run';
      return queueFor(this.ephemeral[transient], transient)(apply);
    }
    return runMutation(this.options, dir, async () => {
      await this.ensureV2(scope, dir);
      return apply();
    });
  }

  private async applyRemove(
    scope: MemoryScope,
    id: string,
    expectedRevision: number,
    workspaceId: string | undefined,
    dir: DocKey | undefined,
    metadata: MemoryRemoveMetadata | undefined,
  ): Promise<boolean> {
    const current = (await this.list(scope, workspaceId)).find((record) => record.id === id);
    if (current === undefined) {
      return false;
    }
    assertRevision(current, expectedRevision);
    const removed = {
      ...current,
      revision: current.revision + 1,
      updatedAt: this.now(),
      ...(metadata?.provenance === undefined ? {} : { provenance: metadata.provenance }),
      ...(metadata?.extensions === undefined ? {} : { extensions: metadata.extensions }),
    };
    if (dir === undefined) {
      const transient = scope as 'session' | 'run';
      const at = this.ephemeral[transient].findIndex((record) => record.id === id);
      this.ephemeral[transient].splice(at, 1);
      this.histories[transient]
        .get(id)
        ?.push({ operation: 'remove', record: removed, at: removed.updatedAt });
      return true;
    }
    await writeRevision(this.options.docs, dir, 'remove', removed);
    return this.options.docs.delete(recordKey(dir, id));
  }

  async history(scope: MemoryScope, id: string): Promise<readonly MemoryRevision[]> {
    const dir = resolveDir(this.options, scope);
    if (dir === undefined) {
      return [...(this.histories[scope as 'session' | 'run'].get(id) ?? [])];
    }
    const manifest = await manifestOf(this.options.docs, dir);
    if (manifest === null) {
      const current = (await this.legacy.list(scope)).find((record) => record.id === id);
      if (current === undefined) {
        return [];
      }
      const record = normalizeLegacy(current);
      return [{ operation: 'add', record, at: record.updatedAt }];
    }
    const revisions =
      manifest.generation === 'legacy-v2'
        ? (await readLegacyV2Revisions(this.options.docs, dir, scope)).filter(
            (revision) => revision.record.id === id,
          )
        : [...(await readCanonicalHistory(this.options.docs, dir, scope, id))];
    revisions.sort((a, b) => a.record.revision - b.record.revision);
    const active = (await this.list(scope)).find((record) => record.id === id);
    const last = revisions.at(-1);
    const committedRevision =
      active?.revision ?? (last?.operation === 'remove' ? last.record.revision : 0);
    return revisions.filter((revision) => revision.record.revision <= committedRevision);
  }
}

export function createMemoryRepository(options: MemoryRepositoryOptions): MemoryRepository {
  return new LocalMemoryRepository(options);
}
