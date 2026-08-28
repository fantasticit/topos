import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';

import {
  MEMORY_MANIFEST,
  createMemoryRepository,
  type MemoryRepositoryOptions,
} from '@/repository';
import { historyKey, recordKey } from '@/repository-documents';
import { recordDocument, revisionDocument } from '@/repository-format';
import { MAX_MEMORY_ID_BYTES } from '@/storage-key';
import type { MemoryRecord, MemoryRevision } from '@/types';

class MemoryDocs implements Pick<DocStore, 'read' | 'write' | 'delete' | 'list'> {
  readonly values = new Map<DocKey, string>();
  readonly writes: DocKey[] = [];

  async read(key: DocKey): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async write(key: DocKey, contents: string): Promise<void> {
    this.values.set(key, contents);
    this.writes.push(key);
  }

  async delete(key: DocKey): Promise<boolean> {
    return this.values.delete(key);
  }

  async list(prefix = ''): Promise<readonly DocKey[]> {
    const head = prefix === '' ? '' : `${prefix}/`;
    return [...this.values.keys()].filter((key) => key.startsWith(head)).sort();
  }
}

function options(docs: MemoryDocs): MemoryRepositoryOptions {
  let now = 100;
  return {
    docs,
    workspaceId: 'workspace-1',
    userMemoryDir: 'users/user-1/memory',
    workspaceMemoryDir: 'workspaces/workspace-1/memory',
    now: () => {
      now += 1;
      return now;
    },
    newId: () => 'memory-1',
  };
}

describe('MemoryRepository 修订语义', () => {
  it('创建、更新和删除只维护一份活动头，并保留不可变审计链', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    const created = await repository.create({
      id: 'stable-id',
      scope: 'workspace',
      recall: 'always',
      text: '初始内容',
      tags: ['规则'],
    });
    const updated = await repository.update('workspace', 'stable-id', {
      expectedRevision: created.revision,
      text: '更新内容',
    });
    const removed = await repository.remove('workspace', 'stable-id', updated?.revision ?? 0);

    expect(removed).toBe(true);
    expect(await repository.list('workspace')).toEqual([]);
    expect(
      (await repository.history('workspace', 'stable-id')).map((item) => item.operation),
    ).toEqual(['add', 'update', 'remove']);
    expect(
      (await repository.history('workspace', 'stable-id')).map((item) => item.record.revision),
    ).toEqual([1, 2, 3]);
  });

  it('过期修订的更新和删除都明确冲突，不覆盖当前内容', async () => {
    const repository = createMemoryRepository(options(new MemoryDocs()));
    await repository.create({ id: 'stable-id', scope: 'workspace', text: '初始内容' });
    await repository.update('workspace', 'stable-id', { expectedRevision: 1, text: '当前内容' });

    await expect(
      repository.update('workspace', 'stable-id', { expectedRevision: 1, text: '过期覆盖' }),
    ).rejects.toMatchObject({ code: 'revision-conflict' });
    await expect(repository.remove('workspace', 'stable-id', 1)).rejects.toMatchObject({
      code: 'revision-conflict',
    });
    expect((await repository.list('workspace'))[0]?.text).toBe('当前内容');
  });

  it('下一次写事务回收活动头之后的孤儿修订，再写入唯一的新修订', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    const created = await repository.create({
      id: 'stable-id',
      scope: 'workspace',
      text: '初始内容',
    });
    const dir = 'workspaces/workspace-1/memory';
    docs.values.set(
      historyKey(dir, created.id, 2),
      revisionDocument({
        operation: 'update',
        record: { ...created, revision: 2, text: '中断写入', updatedAt: 102 },
        at: 102,
      }),
    );
    docs.values.set(historyKey(dir, created.id, 9), '{');

    await repository.update('workspace', created.id, {
      expectedRevision: 1,
      text: '正式更新',
    });

    expect(docs.values.has(historyKey(dir, created.id, 9))).toBe(false);
    expect(
      (await repository.history('workspace', created.id)).map((entry) => entry.record.text),
    ).toEqual(['初始内容', '正式更新']);
  });

  it('审计读取只返回活动头已经提交的修订，忽略中断留下的更高版本', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    const created = await repository.create({
      id: 'stable-id',
      scope: 'workspace',
      text: '已提交内容',
    });
    const dir = 'workspaces/workspace-1/memory';
    docs.values.set(
      historyKey(dir, created.id, 2),
      revisionDocument({
        operation: 'update',
        record: { ...created, revision: 2, text: '未提交内容', updatedAt: 102 },
        at: 102,
      }),
    );

    expect(
      (await repository.history('workspace', created.id)).map((entry) => entry.record.text),
    ).toEqual(['已提交内容']);
  });

  it('共享会话桶的并发更新只允许一个写者提交', async () => {
    const docs = new MemoryDocs();
    const sessionRecords: MemoryRecord[] = [];
    const sessionHistory = new Map<string, MemoryRevision[]>();
    const first = createMemoryRepository({ ...options(docs), sessionRecords, sessionHistory });
    const second = createMemoryRepository({ ...options(docs), sessionRecords, sessionHistory });
    await first.create({ id: 'session-shared', scope: 'session', text: '初始内容' });

    const results = await Promise.allSettled([
      first.update('session', 'session-shared', { expectedRevision: 1, text: '写者一' }),
      second.update('session', 'session-shared', { expectedRevision: 1, text: '写者二' }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect((await first.list('session'))[0]?.revision).toBe(2);
  });

  it('长期写入经过宿主协调器，会话和运行记忆不调用文件协调器', async () => {
    const docs = new MemoryDocs();
    const keys: string[] = [];
    const repository = createMemoryRepository({
      ...options(docs),
      coordinator: {
        async runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
          keys.push(key);
          return task();
        },
      },
    });

    await repository.create({ scope: 'session', text: '会话内容' });
    await repository.create({ id: 'persistent', scope: 'workspace', text: '长期内容' });
    await repository.update('workspace', 'persistent', { expectedRevision: 1, text: '更新内容' });
    await repository.remove('workspace', 'persistent', 2);

    expect(keys).toEqual([
      'workspaces/workspace-1/memory',
      'workspaces/workspace-1/memory',
      'workspaces/workspace-1/memory',
    ]);
  });

  it('拒绝无效输入与重复标识，并明确返回不存在的更新和删除', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    const invalidInputs = [
      { scope: 'session' as const, text: ' ' },
      { id: ' ', scope: 'session' as const, text: '内容' },
      { scope: 'session' as const, text: '内容', tags: [''] },
      { scope: 'session' as const, text: '内容', extensions: { invalid: true } },
    ];

    for (const input of invalidInputs) {
      await expect(repository.create(input)).rejects.toMatchObject({ code: 'invalid-input' });
    }

    await repository.create({ id: 'duplicate-session', scope: 'session', text: '内容' });
    await expect(
      repository.create({ id: 'duplicate-session', scope: 'session', text: '重复' }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
    await repository.create({ id: 'duplicate-workspace', scope: 'workspace', text: '内容' });
    await expect(
      repository.create({ id: 'duplicate-workspace', scope: 'workspace', text: '重复' }),
    ).rejects.toMatchObject({ code: 'invalid-input' });

    await expect(
      repository.update('workspace', 'missing', { expectedRevision: 1, text: '内容' }),
    ).resolves.toBeNull();
    await expect(repository.remove('workspace', 'missing', 1)).resolves.toBe(false);
    await expect(repository.history('run', 'missing')).resolves.toEqual([]);
  });

  it('缺省标识可生成且临时作用域完整保留更新与删除审计链', async () => {
    const repository = createMemoryRepository({
      ...options(new MemoryDocs()),
      newId: undefined,
    });
    const created = await repository.create({ scope: 'run', text: '临时内容' });
    const updated = await repository.update('run', created.id, {
      expectedRevision: 1,
      text: '更新内容',
    });
    const removed = await repository.remove('run', created.id, updated?.revision ?? 0, undefined, {
      provenance: { runId: 'run-1' },
      extensions: { 'audit.reason': 'completed' },
    });

    expect(created.id).toMatch(/^mem-/u);
    expect(removed).toBe(true);
    expect(await repository.get?.('run', created.id)).toBeNull();
    expect((await repository.history('run', created.id)).map((entry) => entry.operation)).toEqual([
      'add',
      'update',
      'remove',
    ]);
  });
});

describe('唯一权威存储格式', () => {
  it('首次写入直接创建无版本目录名的清单、活动头与历史', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    const repository = createMemoryRepository(options(docs));

    await repository.create({ id: 'memory-1', scope: 'workspace', text: '唯一格式' });

    expect(docs.writes).toEqual([
      `${dir}/${MEMORY_MANIFEST}`,
      historyKey(dir, 'memory-1', 1),
      recordKey(dir, 'memory-1'),
    ]);
    expect([...docs.values.keys()].some((key) => key.includes('/v2/'))).toBe(false);
    expect(JSON.parse(docs.values.get(`${dir}/${MEMORY_MANIFEST}`) as string)).toEqual({
      formatVersion: 1,
      minReaderVersion: 1,
      recordSchemaVersion: 1,
      createdAt: 102,
    });
  });

  it('旧 JSONL 不读取、不迁移，也不会污染新仓储', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    docs.values.set(
      `${dir}/memory.jsonl`,
      `${JSON.stringify({ id: 'legacy', text: '旧内容', source: 'model', at: 42 })}\n`,
    );
    const repository = createMemoryRepository(options(docs));

    expect(await repository.list('workspace')).toEqual([]);
    expect(await repository.history('workspace', 'legacy')).toEqual([]);
    await repository.create({ id: 'current', scope: 'workspace', text: '当前内容' });

    expect((await repository.list('workspace')).map((record) => record.id)).toEqual(['current']);
    expect(docs.values.get(`${dir}/memory.jsonl`)).toContain('旧内容');
  });

  it('未来格式要求更高读取版本时拒绝读写，不能覆盖未知数据', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    docs.values.set(
      `${dir}/${MEMORY_MANIFEST}`,
      JSON.stringify({
        formatVersion: 1,
        minReaderVersion: 99,
        recordSchemaVersion: 1,
        createdAt: 1,
      }),
    );
    const before = new Map(docs.values);
    const repository = createMemoryRepository(options(docs));

    await expect(repository.list('workspace')).rejects.toMatchObject({
      code: 'unsupported-version',
    });
    await expect(
      repository.create({ id: 'new', scope: 'workspace', text: '不得写入' }),
    ).rejects.toMatchObject({ code: 'unsupported-version' });
    expect(docs.values).toEqual(before);
  });

  it('扫描隔离坏记录，召回仍可使用同一作用域内的健康记录', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    const repository = createMemoryRepository(options(docs));
    const healthy = await repository.create({
      id: 'healthy',
      scope: 'workspace',
      text: '健康记录',
    });
    docs.values.set(`${dir}/records/id-626164.json`, '{');

    const scan = await repository.scan?.('workspace');

    expect(scan?.records).toEqual([healthy]);
    expect(scan?.problems).toMatchObject([{ code: 'corrupt-record' }]);
    await expect(repository.list('workspace')).resolves.toEqual([healthy]);
  });

  it('自定义标识按 UTF-8 字节数设上限，在进入文件系统前给出稳定错误', async () => {
    const repository = createMemoryRepository(options(new MemoryDocs()));

    await expect(
      repository.create({
        id: 'a'.repeat(MAX_MEMORY_ID_BYTES + 1),
        scope: 'workspace',
        text: '过长标识',
      }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(
      repository.create({ id: '记'.repeat(33), scope: 'session', text: '多字节过长标识' }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
    const generated = createMemoryRepository({
      ...options(new MemoryDocs()),
      newId: () => 'g'.repeat(MAX_MEMORY_ID_BYTES + 1),
    });
    await expect(
      generated.create({ scope: 'run', text: '生成器也必须受限' }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
  });

  it('未选择工作区时不需要编造工作区目录，用户记忆仍可用且工作区访问明确拒绝', async () => {
    const repository = createMemoryRepository({
      docs: new MemoryDocs(),
      userMemoryDir: 'users/user-1/memory',
    });
    await repository.create({ id: 'user-only', scope: 'user', text: '用户记忆' });

    await expect(repository.list('user')).resolves.toMatchObject([{ id: 'user-only' }]);
    await expect(repository.list('workspace')).rejects.toMatchObject({ code: 'scope-forbidden' });
  });

  it('不存在清单时旁路写入的活动文档不会被采纳或在首次写入后复活', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    const record: MemoryRecord = {
      id: 'forged',
      revision: 1,
      scope: 'workspace',
      recall: 'always',
      text: '旁路内容',
      tags: [],
      source: 'user',
      createdAt: 1,
      updatedAt: 1,
    };
    docs.values.set(recordKey(dir, record.id), recordDocument(record));
    const repository = createMemoryRepository(options(docs));

    expect(await repository.list('workspace')).toEqual([]);
    await expect(
      repository.create({ id: 'current', scope: 'workspace', text: '不得猜测提交状态' }),
    ).rejects.toMatchObject({ code: 'corrupt-record' });
    expect(await repository.list('workspace')).toEqual([]);
  });
});

describe('作用域边界', () => {
  it('跨工作区读取与删除均被拒绝', async () => {
    const repository = createMemoryRepository(options(new MemoryDocs()));

    await expect(repository.list('workspace', 'workspace-2')).rejects.toMatchObject({
      code: 'scope-forbidden',
    });
    await expect(
      repository.remove('workspace', 'memory-1', 1, 'workspace-2'),
    ).rejects.toMatchObject({
      code: 'scope-forbidden',
    });
  });
});
