import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';

import {
  MEMORY_V2_MANIFEST,
  createMemoryRepository,
  type MemoryRepositoryOptions,
} from '@/repository';
import { historyDir, recordKey } from '@/repository-documents';
import { MemoryError } from '@/types';
import type {
  MemoryCreateInput,
  MemoryRecordV2,
  MemoryRepository,
  MemoryRepositoryScan,
  MemoryRevision,
} from '@/types';

class MemoryDocs implements Pick<DocStore, 'read' | 'write' | 'delete' | 'list'> {
  readonly values = new Map<DocKey, string>();
  readonly writes: DocKey[] = [];
  failOnceAt: DocKey | undefined;
  failOnceDeleteAt: DocKey | undefined;

  async read(key: DocKey): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async write(key: DocKey, contents: string): Promise<void> {
    if (this.failOnceAt === key) {
      this.failOnceAt = undefined;
      throw new Error('模拟迁移中断');
    }
    this.values.set(key, contents);
    this.writes.push(key);
  }

  async delete(key: DocKey): Promise<boolean> {
    if (this.failOnceDeleteAt === key) {
      this.failOnceDeleteAt = undefined;
      throw new Error('模拟旧别名清理中断');
    }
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

describe('MemoryRepository V2 修订语义', () => {
  it('共享会话桶的并发更新原子校验修订，只允许一个写者提交', async () => {
    const docs = new MemoryDocs();
    const sessionRecords: MemoryRecordV2[] = [];
    const sessionHistory = new Map<string, MemoryRevision[]>();
    const shared = { sessionRecords, sessionHistory };
    const first = createMemoryRepository({ ...options(docs), ...shared });
    const second = createMemoryRepository({ ...options(docs), ...shared });
    await first.create({ id: 'session-shared', scope: 'session', text: '初始内容' });

    const results = await Promise.allSettled([
      first.update('session', 'session-shared', { expectedRevision: 1, text: '写者一' }),
      second.update('session', 'session-shared', { expectedRevision: 1, text: '写者二' }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect((await first.list('session'))[0]?.revision).toBe(2);
  });

  it('长期作用域的创建、更新与删除都经过宿主写协调器', async () => {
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

    await repository.create({ id: 'coordinated', scope: 'workspace', text: '初始内容' });
    await repository.update('workspace', 'coordinated', {
      expectedRevision: 1,
      text: '更新内容',
    });
    await repository.remove('workspace', 'coordinated', 2);

    expect(keys).toEqual([
      'workspaces/workspace-1/memory',
      'workspaces/workspace-1/memory',
      'workspaces/workspace-1/memory',
    ]);
  });

  it('磁盘格式要求更高读取版本时明确拒绝写入，不能把未来数据当损坏或覆盖', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    docs.values.set(
      `${dir}/${MEMORY_V2_MANIFEST}`,
      JSON.stringify({
        formatVersion: 2,
        minReaderVersion: 99,
        recordSchemaVersion: 2,
        generation: 'future',
      }),
    );
    const repository = createMemoryRepository(options(docs));

    await expect(repository.create({ scope: 'workspace', text: '不能写入' })).rejects.toMatchObject(
      { code: 'unsupported-version' },
    );
    expect(docs.values.size).toBe(1);
  });

  it('命名扩展字段经过原位更新仍原样保留，旧代码不能把未来数据抹掉', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    const input = {
      id: 'extensible',
      scope: 'workspace',
      text: '带扩展的记录',
      extensions: { 'vendor.preference': { weight: 3 } },
    } as MemoryCreateInput;

    await repository.create(input);
    const updated = await repository.update('workspace', 'extensible', {
      expectedRevision: 1,
      text: '更新正文',
    });

    expect(updated).toMatchObject({
      revision: 2,
      extensions: { 'vendor.preference': { weight: 3 } },
    });
  });

  it('不同标识即使十六进制文本相同也必须落到不同记录，不能互相覆盖', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));

    await repository.create({ id: '!', scope: 'workspace', text: '感叹号标识' });
    await repository.create({ id: '21', scope: 'workspace', text: '数字标识' });

    expect((await repository.list('workspace')).map((record) => record.id)).toEqual(['!', '21']);
  });

  it('扫描时隔离单条损坏文档并返回诊断，其余活动记录仍然可用', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    await repository.create({ id: 'healthy', scope: 'workspace', text: '正常记录' });
    docs.values.set('workspaces/workspace-1/memory/v2/records/id-bad.json', '{');

    const scan = await (
      repository as MemoryRepository & {
        scan(scope: 'workspace'): Promise<MemoryRepositoryScan>;
      }
    ).scan('workspace');

    expect(scan.records.map((record) => record.id)).toEqual(['healthy']);
    expect(scan.problems).toMatchObject([{ scope: 'workspace', code: 'corrupt-record' }]);
  });

  it('活动文档声明的作用域必须与所在仓储一致，不能借错目录跨作用域泄漏', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    await repository.create({ id: 'healthy', scope: 'workspace', text: '工作区内容' });
    docs.values.set(
      'workspaces/workspace-1/memory/v2/records/id-666f72676564.json',
      JSON.stringify({
        schemaVersion: 2,
        id: 'forged',
        revision: 1,
        scope: 'user',
        recall: 'always',
        text: '不应从工作区目录读出的用户内容',
        tags: [],
        source: 'user',
        createdAt: 1,
        updatedAt: 1,
        extensions: {},
      }),
    );

    const scan = await repository.scan?.('workspace');

    expect(scan?.records.map((record) => record.id)).toEqual(['healthy']);
    expect(scan?.problems).toMatchObject([{ scope: 'workspace', code: 'corrupt-record' }]);
  });

  it('工作区记录拒绝跨工作区读取，用户记录不受工作区参数影响', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    await repository.create({ scope: 'workspace', text: '仅当前工作区可见', source: 'model' });

    await expect(repository.list('workspace', 'workspace-2')).rejects.toMatchObject({
      code: 'scope-forbidden',
    } satisfies Partial<MemoryError>);
    await expect(repository.list('user', 'workspace-2')).resolves.toEqual([]);
  });

  it('创建活动记录时写入单记录文档、初始修订与最后生效的 V2 标记', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));

    const record = await repository.create({
      scope: 'workspace',
      recall: 'always',
      text: '回答默认使用中文',
      tags: ['preference'],
      source: 'user',
    });

    expect(record).toEqual({
      id: 'memory-1',
      revision: 1,
      scope: 'workspace',
      recall: 'always',
      text: '回答默认使用中文',
      tags: ['preference'],
      source: 'user',
      createdAt: 101,
      updatedAt: 101,
    });
    expect(await repository.list('workspace')).toEqual([record]);
    expect(docs.writes).toContain(`workspaces/workspace-1/memory/${MEMORY_V2_MANIFEST}`);
    expect([...docs.values.keys()]).toEqual(
      expect.arrayContaining([
        'workspaces/workspace-1/memory/v2/records/id-6d656d6f72792d31.json',
        'workspaces/workspace-1/memory/v2/history/id-6d656d6f72792d31/1.json',
      ]),
    );
  });

  it('更新需要匹配预期修订，并保留不可变历史', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    await repository.create({ scope: 'workspace', text: '旧内容', source: 'model' });

    const updated = await repository.update('workspace', 'memory-1', {
      expectedRevision: 1,
      text: '新内容',
    });

    expect(updated).toMatchObject({ revision: 2, text: '新内容', source: 'model' });
    expect(await repository.history('workspace', 'memory-1')).toMatchObject([
      { operation: 'add', record: { revision: 1, text: '旧内容' } },
      { operation: 'update', record: { revision: 2, text: '新内容' } },
    ]);
    await expect(
      repository.update('workspace', 'memory-1', { expectedRevision: 1, text: '过期覆盖' }),
    ).rejects.toMatchObject({ code: 'revision-conflict' } satisfies Partial<MemoryError>);
    expect((await repository.list('workspace'))[0]?.text).toBe('新内容');
  });

  it('活动头写入失败时新修订不算提交，重启后仍只看到旧内容与旧历史', async () => {
    const docs = new MemoryDocs();
    const first = createMemoryRepository(options(docs));
    await first.create({ id: 'crash-safe', scope: 'workspace', text: '提交前内容' });
    const activeKey = [...docs.values.keys()].find((key) => key.includes('/records/')) as DocKey;
    docs.failOnceAt = activeKey;

    await expect(
      first.update('workspace', 'crash-safe', { expectedRevision: 1, text: '未提交内容' }),
    ).rejects.toThrow('模拟迁移中断');

    const reopened = createMemoryRepository(options(docs));
    expect((await reopened.list('workspace'))[0]?.text).toBe('提交前内容');
    expect(await reopened.history('workspace', 'crash-safe')).toMatchObject([
      { operation: 'add', record: { revision: 1, text: '提交前内容' } },
    ]);
  });

  it('删除同样执行版本检查，并把删除动作留在修订历史中', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    await repository.create({ scope: 'workspace', text: '待删除', source: 'model' });

    await expect(repository.remove('workspace', 'memory-1', 2)).rejects.toMatchObject({
      code: 'revision-conflict',
    } satisfies Partial<MemoryError>);
    expect(await repository.remove('workspace', 'memory-1', 1)).toBe(true);
    expect(await repository.list('workspace')).toEqual([]);
    expect(await repository.history('workspace', 'memory-1')).toMatchObject([
      { operation: 'add', record: { revision: 1 } },
      { operation: 'remove', record: { revision: 2, text: '待删除' } },
    ]);
  });

  it('创建逐项拒绝空正文、空标识、空标签与未命名空间化扩展键', async () => {
    const repository = createMemoryRepository(options(new MemoryDocs()));
    for (const input of [
      { scope: 'workspace', text: ' ' },
      { id: ' ', scope: 'workspace', text: '内容' },
      { scope: 'workspace', text: '内容', tags: [''] },
      { scope: 'workspace', text: '内容', extensions: { vendor: true } },
      { scope: 'workspace', text: '内容', extensions: { '': true } },
    ]) {
      await expect(repository.create(input as MemoryCreateInput)).rejects.toMatchObject({
        code: 'invalid-input',
      });
    }
  });

  it('会话与运行记忆完整支持创建、读取、更新、删除和修订历史', async () => {
    const repository = createMemoryRepository({
      ...options(new MemoryDocs()),
      newId: undefined,
      now: () => 123,
    });
    const created = await repository.create({ scope: 'session', text: '会话内容' });

    expect(created.id).toMatch(/^mem-/u);
    await expect(repository.get?.('session', created.id)).resolves.toMatchObject({ revision: 1 });
    await expect(repository.scan?.('session')).resolves.toMatchObject({ problems: [] });
    await expect(
      repository.create({ id: created.id, scope: 'session', text: '重复内容' }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(
      repository.update('session', created.id, {
        expectedRevision: 1,
        recall: 'always',
        text: '更新内容',
        tags: ['临时'],
        source: 'user',
        provenance: { sessionId: 's1' },
        extensions: { 'vendor.state': true },
      }),
    ).resolves.toMatchObject({ revision: 2, recall: 'always', text: '更新内容' });
    await expect(
      repository.update('session', 'missing', { expectedRevision: 1 }),
    ).resolves.toBeNull();
    await expect(repository.remove('run', 'missing', 1)).resolves.toBe(false);
    await expect(
      repository.remove('session', created.id, 2, undefined, {
        provenance: { sessionId: 's1', approvedAt: 124 },
        extensions: { 'vendor.removed': true },
      }),
    ).resolves.toBe(true);
    await expect(repository.history('session', created.id)).resolves.toMatchObject([
      { operation: 'add' },
      { operation: 'update' },
      { operation: 'remove', record: { revision: 3 } },
    ]);
    await expect(repository.get?.('session', created.id)).resolves.toBeNull();
  });

  it('长期记录只从规范活动头直读，当前格式不回退到非规范副本', async () => {
    const docs = new MemoryDocs();
    const repository = createMemoryRepository(options(docs));
    await repository.create({ id: 'direct', scope: 'workspace', text: '直读内容' });

    await expect(repository.get?.('workspace', 'direct')).resolves.toMatchObject({ id: 'direct' });
    const active = [...docs.values.keys()].find((key) => key.includes('/records/')) as DocKey;
    const raw = docs.values.get(active) as string;
    docs.values.delete(active);
    docs.values.set('workspaces/workspace-1/memory/v2/records/legacy-name.json', raw);

    await expect(repository.get?.('workspace', 'direct')).resolves.toBeNull();
    await expect(repository.list('workspace')).rejects.toMatchObject({ code: 'corrupt-record' });
    await expect(repository.get?.('workspace', 'missing')).resolves.toBeNull();
  });

  it('V1 无目标记录时查询与历史均为空', async () => {
    const repository = createMemoryRepository(options(new MemoryDocs()));

    await expect(repository.get?.('workspace', 'missing')).resolves.toBeNull();
    await expect(repository.history('workspace', 'missing')).resolves.toEqual([]);
  });

  it('修订历史只读取精确规范路径，递归目录里的错放副本不能进入审计链', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    const repository = createMemoryRepository(options(docs));
    await repository.create({ id: 'audited', scope: 'workspace', text: '规范记录' });
    docs.values.set(
      `${historyDir(dir, 'audited')}/backup/1.json`,
      JSON.stringify({
        schemaVersion: 2,
        operation: 'add',
        record: {
          id: 'forged',
          revision: 1,
          scope: 'workspace',
          recall: 'relevant',
          text: '错放修订',
          tags: [],
          source: 'model',
          createdAt: 1,
          updatedAt: 1,
          extensions: {},
        },
        at: 1,
      }),
    );

    await expect(repository.history('workspace', 'audited')).resolves.toMatchObject([
      { operation: 'add', record: { id: 'audited', revision: 1 } },
    ]);
  });
});

describe('MemoryRepository V1 惰性迁移', () => {
  it('旧 V2 平面记录在首次写入时升级 schema 与无碰撞路径，且不会留下双份活动记录', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    docs.values.set(
      `${dir}/${MEMORY_V2_MANIFEST}`,
      JSON.stringify({ version: 2, count: 1, digest: 'legacy', migratedAt: 42 }),
    );
    docs.values.set(
      `${dir}/v2/records/legacy-1.json`,
      JSON.stringify({
        id: 'legacy-1',
        revision: 1,
        scope: 'workspace',
        recall: 'relevant',
        text: '旧 V2 内容',
        tags: [],
        source: 'model',
        createdAt: 42,
        updatedAt: 42,
      }),
    );
    const repository = createMemoryRepository(options(docs));

    await repository.update('workspace', 'legacy-1', {
      expectedRevision: 1,
      text: '升级后的内容',
    });

    expect(await repository.list('workspace')).toMatchObject([
      { id: 'legacy-1', revision: 2, text: '升级后的内容' },
    ]);
    expect(JSON.parse(docs.values.get(`${dir}/${MEMORY_V2_MANIFEST}`) as string)).toMatchObject({
      formatVersion: 2,
      minReaderVersion: 2,
      recordSchemaVersion: 2,
    });
  });

  it('旧 V2 在规范头写成、旧别名尚未清理时中断，下一次写入仍可恢复升级', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    const alias = `${dir}/v2/records/legacy-1.json`;
    docs.values.set(
      `${dir}/${MEMORY_V2_MANIFEST}`,
      JSON.stringify({ version: 2, count: 1, digest: 'legacy', migratedAt: 42 }),
    );
    docs.values.set(
      alias,
      JSON.stringify({
        id: 'legacy-1',
        revision: 1,
        scope: 'workspace',
        recall: 'relevant',
        text: '旧 V2 内容',
        tags: [],
        source: 'model',
        createdAt: 42,
        updatedAt: 42,
      }),
    );
    docs.failOnceDeleteAt = alias;
    const repository = createMemoryRepository(options(docs));

    await expect(
      repository.update('workspace', 'legacy-1', { expectedRevision: 1, text: '第一次更新' }),
    ).rejects.toThrow('模拟旧别名清理中断');
    expect(docs.values.has(recordKey(dir, 'legacy-1'))).toBe(true);
    expect(docs.values.has(alias)).toBe(true);

    await expect(
      repository.update('workspace', 'legacy-1', { expectedRevision: 1, text: '恢复后更新' }),
    ).resolves.toMatchObject({ revision: 2, text: '恢复后更新' });
    expect(docs.values.has(alias)).toBe(false);
  });

  it('只读时把 JSONL 归一为 V2 形状，但不改盘', async () => {
    const docs = new MemoryDocs();
    docs.values.set(
      'workspaces/workspace-1/memory/memory.jsonl',
      `${JSON.stringify({ id: 'legacy-1', text: '旧记忆', source: 'model', at: 42 })}\n`,
    );
    const repository = createMemoryRepository(options(docs));

    expect(await repository.list('workspace')).toEqual([
      {
        id: 'legacy-1',
        revision: 1,
        scope: 'workspace',
        recall: 'relevant',
        text: '旧记忆',
        tags: [],
        source: 'model',
        createdAt: 42,
        updatedAt: 42,
      },
    ]);
    expect(docs.writes).toEqual([]);
  });

  it('首次写入先物化全部旧记录并校验，再把 V2 标记作为最后一次写入', async () => {
    const docs = new MemoryDocs();
    docs.values.set(
      'workspaces/workspace-1/memory/memory.jsonl',
      `${JSON.stringify({ id: 'legacy-1', text: '旧记忆', source: 'model', at: 42 })}\n`,
    );
    const repository = createMemoryRepository({ ...options(docs), newId: () => 'memory-2' });

    await repository.create({ scope: 'workspace', text: '新记忆', source: 'model' });

    expect((await repository.list('workspace')).map((record) => record.id)).toEqual([
      'legacy-1',
      'memory-2',
    ]);
    expect(docs.writes.at(-3)).toBe(`workspaces/workspace-1/memory/${MEMORY_V2_MANIFEST}`);
    expect(docs.values.has('workspaces/workspace-1/memory/memory.jsonl')).toBe(true);
  });

  it('标记写入前中断仍以 V1 为真相，重试可安全完成且不重复记录', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    docs.values.set(
      `${dir}/memory.jsonl`,
      `${JSON.stringify({ id: 'legacy-1', text: '旧记忆', source: 'model', at: 42 })}\n`,
    );
    docs.failOnceAt = `${dir}/${MEMORY_V2_MANIFEST}`;
    const repository = createMemoryRepository({ ...options(docs), newId: () => 'memory-2' });

    await expect(
      repository.create({ scope: 'workspace', text: '新记忆', source: 'model' }),
    ).rejects.toThrow('模拟迁移中断');
    expect(await repository.list('workspace')).toMatchObject([
      { id: 'legacy-1', revision: 1, text: '旧记忆' },
    ]);

    await repository.create({ scope: 'workspace', text: '新记忆', source: 'model' });
    expect((await repository.list('workspace')).map((record) => record.id)).toEqual([
      'legacy-1',
      'memory-2',
    ]);
    expect(await repository.history('workspace', 'legacy-1')).toHaveLength(1);
  });

  it('迁移中断后 V1 删除或改名记录时，重试会清掉未提交的旧 V2 活动头', async () => {
    const docs = new MemoryDocs();
    const dir = 'workspaces/workspace-1/memory';
    const legacyKey = `${dir}/memory.jsonl`;
    docs.values.set(
      legacyKey,
      `${JSON.stringify({ id: 'legacy-old', text: '迁移前记录', source: 'model', at: 42 })}\n`,
    );
    docs.failOnceAt = `${dir}/${MEMORY_V2_MANIFEST}`;
    const repository = createMemoryRepository({ ...options(docs), newId: () => 'memory-new' });
    await expect(
      repository.create({ scope: 'workspace', text: '触发首次迁移', source: 'model' }),
    ).rejects.toThrow('模拟迁移中断');
    docs.values.set(
      legacyKey,
      `${JSON.stringify({ id: 'legacy-renamed', text: '迁移后记录', source: 'model', at: 43 })}\n`,
    );

    await repository.create({ scope: 'workspace', text: '重试写入', source: 'model' });

    expect((await repository.list('workspace')).map((record) => record.id)).toEqual([
      'legacy-renamed',
      'memory-new',
    ]);
    expect([...docs.values.keys()].some((key) => key.includes('6c65676163792d6f6c64'))).toBe(false);
  });

  it('标记写入后重启只读 V2，旧 JSONL 的后续变化不再参与检索', async () => {
    const docs = new MemoryDocs();
    const legacyKey = 'workspaces/workspace-1/memory/memory.jsonl';
    docs.values.set(
      legacyKey,
      `${JSON.stringify({ id: 'legacy-1', text: '迁移前内容', source: 'model', at: 42 })}\n`,
    );
    const first = createMemoryRepository({ ...options(docs), newId: () => 'memory-2' });
    await first.create({ scope: 'workspace', text: '迁移触发记录', source: 'model' });
    docs.values.set(
      legacyKey,
      `${JSON.stringify({ id: 'legacy-1', text: '迁移后篡改', source: 'model', at: 99 })}\n`,
    );

    const reopened = createMemoryRepository(options(docs));
    expect(
      (await reopened.list('workspace')).find((record) => record.id === 'legacy-1')?.text,
    ).toBe('迁移前内容');
  });
});
