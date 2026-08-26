import { describe, expect, it } from 'vitest';

import type { DocKey } from '@topos/core';

import {
  manifestDocument,
  parseManifest,
  parseRecordDocument,
  parseRevisionDocument,
  readObject,
  recordDocument,
  revisionDocument,
} from '@/repository-format';
import {
  clearUncommittedV2,
  directChildNamedKey,
  digestOf,
  historyDir,
  historyKey,
  manifestKey,
  manifestOf,
  readCanonicalHistory,
  readLegacyV2Revisions,
  readV2Records,
  recordKey,
  removeRevisionAliases,
  scanV2Records,
  writeRevision,
} from '@/repository-documents';
import { MemoryError, type MemoryRecordV2 } from '@/types';

class Docs {
  readonly values = new Map<DocKey, string>();

  async read(key: DocKey): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async write(key: DocKey, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async delete(key: DocKey): Promise<boolean> {
    return this.values.delete(key);
  }

  async list(prefix = ''): Promise<readonly DocKey[]> {
    const head = prefix === '' ? '' : `${prefix}/`;
    return [...this.values.keys()].filter((key) => key.startsWith(head)).sort();
  }
}

const KEY = 'memory/v2/record.json';
const RECORD: MemoryRecordV2 = {
  id: 'memory-1',
  revision: 1,
  scope: 'workspace',
  recall: 'relevant',
  text: '稳定内容',
  tags: ['事实'],
  source: 'model',
  createdAt: 10,
  updatedAt: 10,
};

function record(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ schemaVersion: 2, ...RECORD, extensions: {}, ...overrides });
}

describe('记忆仓储文档格式', () => {
  it('记录与修订文档可往返，并兼容缺省 schemaVersion 的旧 V2 记录', () => {
    expect(parseRecordDocument(recordDocument(RECORD), KEY)).toEqual(RECORD);
    expect(parseRecordDocument(JSON.stringify(RECORD), KEY)).toEqual(RECORD);
    const revision = { operation: 'update' as const, record: RECORD, at: 11 };
    expect(parseRevisionDocument(revisionDocument(revision), KEY)).toEqual(revision);
  });

  it('逐项拒绝损坏记录与不受支持的未来记录', () => {
    const invalidDocuments = [
      '{',
      '[]',
      record({ schemaVersion: 0 }),
      record({ schemaVersion: 3 }),
      record({ id: '' }),
      record({ revision: 0 }),
      record({ scope: 'global' }),
      record({ recall: 'sometimes' }),
      record({ text: '' }),
      record({ tags: [''] }),
      record({ source: 'unknown' }),
      record({ createdAt: Number.NaN }),
      record({ updatedAt: 'today' }),
      record({ extensions: [] }),
      record({ provenance: [] }),
    ];

    for (const raw of invalidDocuments) {
      expect(() => parseRecordDocument(raw, KEY)).toThrow(MemoryError);
    }
  });

  it('修订文档拒绝无效操作、嵌套记录与时间', () => {
    for (const value of [
      { schemaVersion: 2, operation: 'replace', record: RECORD, at: 11 },
      { schemaVersion: 2, operation: 'add', record: null, at: 11 },
      { schemaVersion: 2, operation: 'add', record: RECORD, at: 'later' },
    ]) {
      expect(() => parseRevisionDocument(JSON.stringify(value), KEY)).toThrow(MemoryError);
    }
  });

  it('manifest 兼容旧标记，并拒绝读取器、格式或记录版本不兼容', () => {
    expect(parseManifest('{"version":2,"migratedAt":42}', KEY)).toMatchObject({
      formatVersion: 2,
      minReaderVersion: 1,
      recordSchemaVersion: 1,
      generation: 'legacy-v2',
      migratedAt: 42,
    });

    for (const overrides of [
      { minReaderVersion: 3 },
      { formatVersion: 3 },
      { recordSchemaVersion: 3 },
      { generation: '' },
    ]) {
      const value = {
        formatVersion: 2,
        minReaderVersion: 2,
        recordSchemaVersion: 2,
        generation: 'current',
        migratedAt: 1,
        ...overrides,
      };
      expect(() => parseManifest(JSON.stringify(value), KEY)).toThrow(MemoryError);
    }

    const current = {
      formatVersion: 2,
      minReaderVersion: 2,
      recordSchemaVersion: 2,
      generation: 'current',
      migratedAt: 0,
      migration: { source: 'v1-jsonl' as const, count: 1, digest: 'digest' },
    };
    expect(parseManifest(manifestDocument(current), KEY)).toEqual(current);
    expect(() => readObject('null', KEY)).toThrow(MemoryError);
  });
});

describe('记忆仓储文档扫描', () => {
  it('忽略非 JSON 与并发消失项，以规范路径为活动头并隔离非规范副本', async () => {
    const docs = new Docs();
    const dir = 'workspace/memory';
    docs.values.set(`${dir}/v2/records/readme.txt`, '忽略');
    docs.values.set(`${dir}/v2/records/missing.json`, recordDocument(RECORD));
    docs.values.set(
      recordKey(dir, RECORD.id),
      recordDocument({ ...RECORD, revision: 2, text: '较新内容', updatedAt: 11 }),
    );
    docs.values.set(
      `${dir}/v2/records/z-conflict.json`,
      recordDocument({ ...RECORD, revision: 2, text: '冲突内容', updatedAt: 11 }),
    );
    const originalRead = docs.read.bind(docs);
    docs.read = async (key) => (key.endsWith('missing.json') ? null : originalRead(key));

    const scan = await scanV2Records(docs, dir, 'workspace');

    expect(scan.records).toMatchObject([{ revision: 2, text: '较新内容' }]);
    expect(scan.problems).toHaveLength(1);
    await expect(readV2Records(docs, dir, 'workspace')).rejects.toMatchObject({
      code: 'corrupt-record',
    });
  });

  it('同一标识只有多个非规范活动文档时隔离整个标识', async () => {
    const docs = new Docs();
    const dir = 'workspace/memory';
    docs.values.set(`${dir}/v2/records/legacy-a.json`, recordDocument(RECORD));
    docs.values.set(
      `${dir}/v2/records/legacy-b.json`,
      recordDocument({ ...RECORD, revision: 2, text: '无权成为活动头', updatedAt: 11 }),
    );

    const scan = await scanV2Records(docs, dir, 'workspace');

    expect(scan.records).toEqual([]);
    expect(scan.problems).toHaveLength(1);
  });

  it('只有显式的旧 V2 升级路径才允许读取单个非规范活动头', async () => {
    const docs = new Docs();
    const dir = 'workspace/memory';
    docs.values.set(`${dir}/v2/records/legacy-name.json`, recordDocument(RECORD));

    expect((await scanV2Records(docs, dir, 'workspace')).records).toEqual([]);
    expect(
      (await scanV2Records(docs, dir, 'workspace', { allowNonCanonical: true })).records,
    ).toEqual([RECORD]);
  });

  it('嵌套目录即使伪造出完整规范后缀，也不能冒充规范活动头', async () => {
    const docs = new Docs();
    const dir = 'workspace/memory';
    docs.values.set(
      `${dir}/v2/records/backup/v2/records/id-6d656d6f72792d31.json`,
      recordDocument(RECORD),
    );

    const scan = await scanV2Records(docs, dir, 'workspace');

    expect(scan.records).toEqual([]);
    expect(scan.problems).toMatchObject([{ scope: 'workspace', code: 'corrupt-record' }]);
  });

  it('规范活动头损坏时不会回退到同标识的非规范副本', async () => {
    const docs = new Docs();
    const dir = 'workspace/memory';
    docs.values.set(recordKey(dir, RECORD.id), '{');
    docs.values.set(`${dir}/v2/records/legacy-copy.json`, recordDocument(RECORD));

    const scan = await scanV2Records(docs, dir, 'workspace');

    expect(scan.records).toEqual([]);
    expect(scan.problems.length).toBeGreaterThanOrEqual(1);
  });

  it('写入修订、读取标记、计算摘要并清理未提交物化', async () => {
    const docs = new Docs();
    const dir = 'workspace/memory';
    const manifest = {
      formatVersion: 2,
      minReaderVersion: 2,
      recordSchemaVersion: 2,
      generation: 'current',
      migratedAt: 10,
    };
    await docs.write(manifestKey(dir), manifestDocument(manifest));
    await writeRevision(docs, dir, 'add', RECORD);
    await docs.write(recordKey(dir, RECORD.id), recordDocument(RECORD));

    expect(await manifestOf(docs, dir)).toEqual(manifest);
    expect(await digestOf([RECORD])).toMatch(/^[a-f0-9]{64}$/u);
    expect(docs.values.has(historyKey(dir, RECORD.id, 1))).toBe(true);

    await clearUncommittedV2(docs, dir);

    expect(await manifestOf(docs, dir)).toEqual(manifest);
    expect([...docs.values.keys()]).toEqual([manifestKey(dir)]);
    expect(await manifestOf(new Docs(), dir)).toBeNull();
  });

  it('旧 V2 修订别名可规范化，规范副本优先且清理后审计链只走精确路径', async () => {
    const docs = new Docs();
    const dir = 'workspace/memory';
    const revision = { operation: 'add' as const, record: RECORD, at: 10 };
    const alias = `${historyDir(dir, RECORD.id)}/legacy-add.json`;
    docs.values.set(alias, revisionDocument(revision));

    await expect(readLegacyV2Revisions(docs, dir, 'workspace')).resolves.toEqual([revision]);
    await writeRevision(docs, dir, revision.operation, revision.record);
    await expect(readLegacyV2Revisions(docs, dir, 'workspace')).resolves.toEqual([revision]);
    docs.values.set(`${historyDir(dir, RECORD.id)}/readme.txt`, '保留非修订文件');

    await removeRevisionAliases(docs, dir, revision);

    expect(docs.values.has(alias)).toBe(false);
    expect(docs.values.has(`${historyDir(dir, RECORD.id)}/readme.txt`)).toBe(true);
    await expect(readCanonicalHistory(docs, dir, 'workspace', RECORD.id)).resolves.toEqual([
      revision,
    ]);
    expect(directChildNamedKey([], '1.json')).toBeUndefined();
  });

  it('旧 V2 同一修订只有多个非规范副本时拒绝猜测，错作用域修订也明确报损坏', async () => {
    const docs = new Docs();
    const dir = 'workspace/memory';
    const revision = { operation: 'add' as const, record: RECORD, at: 10 };
    docs.values.set(`${historyDir(dir, RECORD.id)}/copy-a.json`, revisionDocument(revision));
    docs.values.set(`${historyDir(dir, RECORD.id)}/copy-b.json`, revisionDocument(revision));

    await expect(readLegacyV2Revisions(docs, dir, 'workspace')).rejects.toMatchObject({
      code: 'corrupt-record',
    });

    docs.values.clear();
    docs.values.set(
      `${historyDir(dir, RECORD.id)}/wrong-scope.json`,
      revisionDocument({ ...revision, record: { ...RECORD, scope: 'user' } }),
    );
    await expect(readLegacyV2Revisions(docs, dir, 'workspace')).rejects.toMatchObject({
      code: 'corrupt-record',
    });
  });

  it('规范修订正文的标识、作用域与修订号必须和精确路径一致', async () => {
    const docs = new Docs();
    const dir = 'workspace/memory';
    docs.values.set(
      historyKey(dir, RECORD.id, 1),
      revisionDocument({
        operation: 'add',
        record: { ...RECORD, id: 'forged' },
        at: 10,
      }),
    );

    await expect(readCanonicalHistory(docs, dir, 'workspace', RECORD.id)).rejects.toMatchObject({
      code: 'corrupt-record',
    });
  });
});
