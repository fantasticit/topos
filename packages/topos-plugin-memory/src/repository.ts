import type { DocKey, DocStore } from '@topos/core';

import {
  MEMORY_RECORD_SCHEMA_VERSION,
  MEMORY_STORAGE_FORMAT_VERSION,
  MEMORY_STORAGE_READER_VERSION,
  manifestDocument,
  parseRecordDocument,
  recordDocument,
  type MemoryManifest,
} from './repository-format.js';
import {
  HISTORY_DIR,
  MEMORY_MANIFEST,
  RECORDS_DIR,
  manifestKey,
  manifestOf,
  removeHistoryAfter,
  recordKey,
  scanMemoryRecords,
  scanCanonicalHistory,
  writeRevision,
} from './repository-documents.js';
import { assertMemoryId } from './storage-key.js';
import {
  MemoryError,
  type MemoryCreateInput,
  type MemoryHistoryScan,
  type MemoryRecord,
  type MemoryRemoveMetadata,
  type MemoryRepository,
  type MemoryRepositoryScan,
  type MemoryRevision,
  type MemoryScope,
  type MemoryUpdateInput,
} from './types.js';

export { MEMORY_MANIFEST };

export type MemoryRepositoryDocStore = Pick<DocStore, 'read' | 'write' | 'delete' | 'list'>;

/** 长期作用域写事务的宿主协调口；Node 组合根可提供跨进程文件锁实现。 */
export interface MemoryMutationCoordinator {
  runExclusive<T>(key: string, task: () => Promise<T>): Promise<T>;
}

export interface MemoryRepositoryOptions {
  readonly docs: MemoryRepositoryDocStore;
  readonly workspaceId?: string | undefined;
  readonly userMemoryDir: DocKey;
  readonly workspaceMemoryDir?: DocKey | undefined;
  readonly now?: (() => number) | undefined;
  readonly newId?: (() => string) | undefined;
  readonly coordinator?: MemoryMutationCoordinator | undefined;
  /** 同一会话的不同运行共享这一只桶。 */
  readonly sessionRecords?: MemoryRecord[] | undefined;
  /** 每个 RunContext 必须得到独立的一只桶。 */
  readonly runRecords?: MemoryRecord[] | undefined;
  readonly sessionHistory?: Map<string, MemoryRevision[]> | undefined;
  readonly runHistory?: Map<string, MemoryRevision[]> | undefined;
}

function invalid(reason: string): MemoryError {
  return new MemoryError('invalid-input', `记忆写入被拒：${reason}。`);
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
  if (scope === 'workspace' && options.workspaceMemoryDir === undefined) {
    throw new MemoryError(
      'scope-forbidden',
      '当前没有打开工作区，无法访问工作区记忆。请先选择一个工作区后重试。',
    );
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
  if (input.id !== undefined) {
    assertMemoryId(input.id);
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

function buildRecord(input: MemoryCreateInput, id: string, at: number): MemoryRecord {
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

function nextRecord(current: MemoryRecord, input: MemoryUpdateInput, at: number): MemoryRecord {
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

function assertRevision(current: MemoryRecord, expected: number): void {
  if (current.revision !== expected) {
    throw new MemoryError(
      'revision-conflict',
      `记忆 ${current.id} 当前修订为 ${String(current.revision)}，请求基于修订 ${String(expected)}；请重新读取。`,
    );
  }
}

class LocalMemoryRepository implements MemoryRepository {
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly ephemeral: Record<'session' | 'run', MemoryRecord[]>;
  private readonly histories: Record<'session' | 'run', Map<string, MemoryRevision[]>>;

  constructor(private readonly options: MemoryRepositoryOptions) {
    this.now = options.now ?? (() => Date.now());
    this.newId = idFactory(this.now, options.newId);
    this.ephemeral = {
      session: options.sessionRecords ?? [],
      run: options.runRecords ?? [],
    };
    this.histories = {
      session: options.sessionHistory ?? new Map(),
      run: options.runHistory ?? new Map(),
    };
  }

  private async ensureStore(dir: DocKey): Promise<void> {
    if ((await manifestOf(this.options.docs, dir)) !== null) {
      return;
    }
    const orphaned = [
      ...(await this.options.docs.list(`${dir}/${RECORDS_DIR}`)),
      ...(await this.options.docs.list(`${dir}/${HISTORY_DIR}`)),
    ];
    if (orphaned.length > 0) {
      throw new MemoryError(
        'corrupt-record',
        `记忆目录 ${dir} 缺少清单但包含结构化记录；系统不会猜测这些记录是否已提交。`,
      );
    }
    const manifest: MemoryManifest = {
      formatVersion: MEMORY_STORAGE_FORMAT_VERSION,
      minReaderVersion: MEMORY_STORAGE_READER_VERSION,
      recordSchemaVersion: MEMORY_RECORD_SCHEMA_VERSION,
      createdAt: this.now(),
    };
    await this.options.docs.write(manifestKey(dir), manifestDocument(manifest));
  }

  async get(scope: MemoryScope, id: string, workspaceId?: string): Promise<MemoryRecord | null> {
    const dir = resolveDir(this.options, scope, workspaceId);
    if (dir === undefined) {
      return this.ephemeral[scope as 'session' | 'run'].find((record) => record.id === id) ?? null;
    }
    if ((await manifestOf(this.options.docs, dir)) === null) {
      return null;
    }
    const key = recordKey(dir, id);
    const raw = await this.options.docs.read(key);
    if (raw === null) {
      return null;
    }
    const record = parseRecordDocument(raw, key);
    if (record.scope !== scope || record.id !== id) {
      throw new MemoryError('corrupt-record', `记忆文档 ${key} 的标识或作用域与路径不一致。`);
    }
    return record;
  }

  async list(scope: MemoryScope, workspaceId?: string): Promise<MemoryRecord[]> {
    const scan = await this.scan(scope, workspaceId);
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
    if ((await manifestOf(this.options.docs, dir)) === null) {
      return { records: [], problems: [] };
    }
    return scanMemoryRecords(this.options.docs, dir, scope);
  }

  async create(input: MemoryCreateInput): Promise<MemoryRecord> {
    validateInput(input);
    const at = this.now();
    const id = input.id ?? this.newId();
    assertMemoryId(id);
    const record = buildRecord(input, id, at);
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
      await this.ensureStore(dir);
      if ((await this.options.docs.read(recordKey(dir, record.id))) !== null) {
        throw invalid(`标识 ${record.id} 已存在`);
      }
      const prior = await scanCanonicalHistory(this.options.docs, dir, input.scope, record.id);
      if (prior.problems.length > 0) {
        throw new MemoryError(prior.problems[0]!.code, prior.problems[0]!.message);
      }
      if (prior.revisions.at(-1)?.operation === 'remove') {
        throw invalid(`标识 ${record.id} 已使用过，不能覆盖既有审计链`);
      }
      await removeHistoryAfter(this.options.docs, dir, record.id, 0);
      await writeRevision(this.options.docs, dir, 'add', record);
      await this.options.docs.write(recordKey(dir, record.id), recordDocument(record));
      return record;
    });
  }

  async update(
    scope: MemoryScope,
    id: string,
    input: MemoryUpdateInput,
  ): Promise<MemoryRecord | null> {
    const dir = resolveDir(this.options, scope);
    const apply = (): Promise<MemoryRecord | null> => this.applyUpdate(scope, id, input, dir);
    if (dir === undefined) {
      return queueFor(this.ephemeral[scope as 'session' | 'run'], scope)(apply);
    }
    return runMutation(this.options, dir, async () => {
      await this.ensureStore(dir);
      return apply();
    });
  }

  private async applyUpdate(
    scope: MemoryScope,
    id: string,
    input: MemoryUpdateInput,
    dir: DocKey | undefined,
  ): Promise<MemoryRecord | null> {
    const current = await this.get(scope, id);
    if (current === null) {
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
      await removeHistoryAfter(this.options.docs, dir, id, current.revision);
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
      return queueFor(this.ephemeral[scope as 'session' | 'run'], scope)(apply);
    }
    return runMutation(this.options, dir, async () => {
      await this.ensureStore(dir);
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
    const current = await this.get(scope, id, workspaceId);
    if (current === null) {
      return false;
    }
    assertRevision(current, expectedRevision);
    const removed: MemoryRecord = {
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
    await removeHistoryAfter(this.options.docs, dir, id, current.revision);
    await writeRevision(this.options.docs, dir, 'remove', removed);
    return this.options.docs.delete(recordKey(dir, id));
  }

  async history(scope: MemoryScope, id: string): Promise<readonly MemoryRevision[]> {
    return (await this.historyScan(scope, id)).revisions;
  }

  async historyScan(scope: MemoryScope, id: string): Promise<MemoryHistoryScan> {
    const dir = resolveDir(this.options, scope);
    if (dir === undefined) {
      return {
        revisions: [...(this.histories[scope as 'session' | 'run'].get(id) ?? [])],
        problems: [],
      };
    }
    if ((await manifestOf(this.options.docs, dir)) === null) {
      return { revisions: [], problems: [] };
    }
    const scan = await scanCanonicalHistory(this.options.docs, dir, scope, id);
    const revisions = [...scan.revisions];
    revisions.sort((a, b) => a.record.revision - b.record.revision);
    const active = await this.get(scope, id);
    const last = revisions.at(-1);
    const committedRevision =
      active?.revision ?? (last?.operation === 'remove' ? last.record.revision : 0);
    return {
      revisions: revisions.filter((revision) => revision.record.revision <= committedRevision),
      problems: scan.problems,
    };
  }
}

export function createMemoryRepository(options: MemoryRepositoryOptions): MemoryRepository {
  return new LocalMemoryRepository(options);
}
