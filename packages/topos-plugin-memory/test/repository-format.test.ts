import { describe, expect, it } from 'vitest';

import type { DocKey } from '@topos/core';

import {
  manifestDocument,
  parseManifest,
  parseRecordDocument,
  parseRevisionDocument,
  recordDocument,
  revisionDocument,
} from '@/repository-format';
import {
  MEMORY_MANIFEST,
  historyKey,
  manifestKey,
  manifestOf,
  readCanonicalHistory,
  readMemoryRecords,
  recordKey,
  scanMemoryRecords,
  scanCanonicalHistory,
  writeRevision,
} from '@/repository-documents';
import type { MemoryRecord } from '@/types';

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

class VanishingDocs extends Docs {
  override async read(key: DocKey): Promise<string | null> {
    return key.endsWith('/vanished.json') ? null : super.read(key);
  }

  override async list(prefix = ''): Promise<readonly DocKey[]> {
    return [...(await super.list(prefix)), `${prefix}/notes.txt`, `${prefix}/vanished.json`];
  }
}

const KEY = 'memory/records/id-6d656d6f72792d31.json';
const RECORD: MemoryRecord = {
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
  return JSON.stringify({ schemaVersion: 1, ...RECORD, extensions: {}, ...overrides });
}

describe('记忆仓储文档格式', () => {
  it('记录、扩展字段与修订文档可无损往返', () => {
    const extended = { ...RECORD, extensions: { 'vendor.feature': { enabled: true } } };
    const revision = { operation: 'update' as const, record: extended, at: 11 };

    expect(parseRecordDocument(recordDocument(extended), KEY)).toEqual(extended);
    expect(parseRevisionDocument(revisionDocument(revision), KEY)).toEqual(revision);
  });

  it('缺少 schemaVersion 的旧形状直接拒绝，不执行隐式兼容', () => {
    expect(() => parseRecordDocument(JSON.stringify(RECORD), KEY)).toThrowError(
      expect.objectContaining({ code: 'corrupt-record' }),
    );
  });

  it('未来记录版本明确报不支持，损坏字段明确报文档损坏', () => {
    expect(() => parseRecordDocument(record({ schemaVersion: 2 }), KEY)).toThrowError(
      expect.objectContaining({ code: 'unsupported-version' }),
    );
    expect(() => parseRecordDocument(record({ revision: 0 }), KEY)).toThrowError(
      expect.objectContaining({ code: 'corrupt-record' }),
    );
    expect(() => parseRecordDocument(record({ extensions: [] }), KEY)).toThrowError(
      expect.objectContaining({ code: 'corrupt-record' }),
    );
  });

  it('清单只接受当前格式，并拒绝要求更高读取器的文档', () => {
    const current = {
      formatVersion: 1,
      minReaderVersion: 1,
      recordSchemaVersion: 1,
      createdAt: 10,
    };

    expect(parseManifest(manifestDocument(current), 'memory/manifest.json')).toEqual(current);
    expect(() =>
      parseManifest(JSON.stringify({ ...current, minReaderVersion: 2 }), 'memory/manifest.json'),
    ).toThrowError(expect.objectContaining({ code: 'unsupported-version' }));
    expect(() =>
      parseManifest(JSON.stringify({ ...current, formatVersion: 2 }), 'memory/manifest.json'),
    ).toThrowError(expect.objectContaining({ code: 'unsupported-version' }));
  });
});

describe('规范活动头与历史', () => {
  it('活动头和历史键不带实现版本目录', () => {
    expect(MEMORY_MANIFEST).toBe('manifest.json');
    expect(manifestKey('memory')).toBe('memory/manifest.json');
    expect(recordKey('memory', 'memory-1')).toBe('memory/records/id-6d656d6f72792d31.json');
    expect(historyKey('memory', 'memory-1', 2)).toBe('memory/history/id-6d656d6f72792d31/2.json');
  });

  it('扫描返回规范健康记录并逐项隔离损坏文档', async () => {
    const docs = new Docs();
    docs.values.set(recordKey('memory', RECORD.id), recordDocument(RECORD));
    docs.values.set('memory/records/id-bad.json', '{');

    const scan = await scanMemoryRecords(docs, 'memory', 'workspace');

    expect(scan.records).toEqual([RECORD]);
    expect(scan.problems).toMatchObject([{ code: 'corrupt-record' }]);
    await expect(readMemoryRecords(docs, 'memory', 'workspace')).rejects.toMatchObject({
      code: 'corrupt-record',
    });
  });

  it('非规范副本和嵌套备份不能冒充活动头', async () => {
    const docs = new Docs();
    docs.values.set('memory/records/copied.json', recordDocument(RECORD));
    docs.values.set(
      'memory/records/backup/records/id-6d656d6f72792d31.json',
      recordDocument(RECORD),
    );

    const scan = await scanMemoryRecords(docs, 'memory', 'workspace');

    expect(scan.records).toEqual([]);
    expect(scan.problems.length).toBeGreaterThan(0);
  });

  it('审计链只读取精确修订键，并校验路径中的标识与修订号', async () => {
    const docs = new Docs();
    await writeRevision(docs, 'memory', 'add', RECORD);
    docs.values.set(
      'memory/history/id-6d656d6f72792d31/copied.json',
      revisionDocument({
        operation: 'add',
        record: RECORD,
        at: 10,
      }),
    );

    expect(await readCanonicalHistory(docs, 'memory', 'workspace', RECORD.id)).toEqual([
      { operation: 'add', record: RECORD, at: 10 },
    ]);
  });

  it('清单读取只认无版本路径', async () => {
    const docs = new Docs();
    const manifest = {
      formatVersion: 1,
      minReaderVersion: 1,
      recordSchemaVersion: 1,
      createdAt: 10,
    };
    docs.values.set('memory/manifest.json', manifestDocument(manifest));

    expect(await manifestOf(docs, 'memory')).toEqual(manifest);
  });

  it('扫描跳过非记录文件与读取期间消失的文档', async () => {
    const docs = new VanishingDocs();
    docs.values.set(recordKey('memory', RECORD.id), recordDocument(RECORD));

    const scan = await scanMemoryRecords(docs, 'memory', 'workspace');

    expect(scan).toEqual({ records: [RECORD], problems: [] });
  });

  it('扫描隔离作用域错位和重复活动头，不让旁路副本参与检索', async () => {
    const docs = new Docs();
    docs.values.set(recordKey('memory', RECORD.id), recordDocument(RECORD));
    docs.values.set('memory/records/copied.json', recordDocument(RECORD));
    const wrongScope = { ...RECORD, id: 'wrong-scope', scope: 'user' as const };
    docs.values.set(recordKey('memory', wrongScope.id), recordDocument(wrongScope));

    const scan = await scanMemoryRecords(docs, 'memory', 'workspace');

    expect(scan.records).toEqual([RECORD]);
    expect(scan.problems).toHaveLength(2);
    expect(scan.problems.every((problem) => problem.code === 'corrupt-record')).toBe(true);
  });

  it('历史修订逐项隔离损坏文档，健康修订仍可读取', async () => {
    const docs = new Docs();
    await writeRevision(docs, 'memory', 'add', RECORD);
    docs.values.set(
      historyKey('memory', RECORD.id, 2),
      revisionDocument({ operation: 'update', record: RECORD, at: 11 }),
    );

    await expect(readCanonicalHistory(docs, 'memory', 'workspace', RECORD.id)).resolves.toEqual([
      { operation: 'add', record: RECORD, at: 10 },
    ]);
    await expect(
      scanCanonicalHistory(docs, 'memory', 'workspace', RECORD.id),
    ).resolves.toMatchObject({
      revisions: [{ operation: 'add' }],
      problems: [{ code: 'corrupt-record' }],
    });
  });
});
