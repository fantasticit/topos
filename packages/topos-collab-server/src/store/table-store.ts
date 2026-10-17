import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { CollaborationError } from './errors.js';

export const PROPERTY_KINDS = [
  'text',
  'number',
  'select',
  'multi_select',
  'date',
  'checkbox',
  'url',
  'email',
  'phone_number',
  'image',
  'attachment',
  'person',
  'currency',
] as const;
export type PropertyKind = (typeof PROPERTY_KINDS)[number];
export type TableSchema = Readonly<Record<string, PropertyKind>>;
export type Properties = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

export interface DataTable {
  readonly id: string;
  readonly pageId: string;
  readonly name: string;
  readonly schema: TableSchema;
}

export interface DataRecord {
  readonly id: string;
  readonly tableId: string;
  readonly version: number;
  readonly properties: Properties;
}

interface TableRow {
  id: string;
  page_id: string;
  name: string;
  schema: string;
}

interface RecordRow {
  id: string;
  table_id: string;
  version: number;
  properties: string;
  field_versions: string;
}

const TABLE_SCHEMA = `
CREATE TABLE IF NOT EXISTS data_tables (
  id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES pages(id), name TEXT NOT NULL, schema TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS data_records (
  id TEXT PRIMARY KEY, table_id TEXT NOT NULL REFERENCES data_tables(id), version INTEGER NOT NULL,
  properties TEXT NOT NULL, field_versions TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS records_by_table ON data_records(table_id, id);
`;

function fail(code: string, message: string): never {
  throw new CollaborationError(code, message);
}

function schemaOf(value: TableSchema): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('INVALID_SCHEMA', '数据表字段定义无效。');
  }
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.length > 50) {
    fail('INVALID_SCHEMA', '数据表字段数须为 1 至 50 个。');
  }
  for (const [name, kind] of entries) {
    if (name.trim().length === 0 || name.length > 100 || !PROPERTY_KINDS.includes(kind)) {
      fail('INVALID_SCHEMA', '数据表字段名称或类型无效。');
    }
  }
}

function validObjectValue(kind: PropertyKind, content: unknown): boolean {
  if (typeof content !== 'object' || content === null || Array.isArray(content)) {
    return false;
  }
  const row = content as Record<string, unknown>;
  if (kind === 'currency') {
    return (
      typeof row.amount === 'number' &&
      Number.isFinite(row.amount) &&
      typeof row.currency === 'string' &&
      /^[A-Z]{3}$/u.test(row.currency)
    );
  }
  if (kind === 'select') {
    return typeof row.opt_id === 'string' && row.opt_id.length > 0;
  }
  return typeof row.id === 'string' && row.id.length > 0 && row.id.length <= 200;
}

function validValue(kind: PropertyKind, content: unknown): boolean {
  if (kind === 'text' || kind === 'url' || kind === 'email' || kind === 'phone_number') {
    return typeof content === 'string' && content.length <= 10_000;
  }
  if (kind === 'number') {
    return typeof content === 'number' && Number.isFinite(content);
  }
  if (kind === 'checkbox') {
    return typeof content === 'boolean';
  }
  if (kind === 'multi_select') {
    return (
      Array.isArray(content) &&
      content.length <= 100 &&
      content.every((item) => typeof item === 'string')
    );
  }
  if (kind === 'date') {
    return typeof content === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/u.test(content);
  }
  return validObjectValue(kind, content);
}

function propertiesOf(schema: TableSchema, properties: Properties): void {
  if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
    fail('INVALID_PROPERTY', '记录字段无效。');
  }
  for (const [field, value] of Object.entries(properties)) {
    const kind = schema[field];
    if (kind === undefined || typeof value !== 'object' || value === null) {
      fail('INVALID_PROPERTY', '记录包含未知字段或无效值。');
    }
    const keys = Object.keys(value);
    if (keys.length !== 1 || keys[0] !== kind) {
      fail('INVALID_PROPERTY', '字段值类型与数据表定义不符。');
    }
    const content = value[kind];
    if (!validValue(kind, content)) {
      fail('INVALID_PROPERTY', '字段值类型与数据表定义不符。');
    }
  }
}

function asTable(row: TableRow): DataTable {
  return {
    id: row.id,
    pageId: row.page_id,
    name: row.name,
    schema: JSON.parse(row.schema) as TableSchema,
  };
}

function asRecord(row: RecordRow): DataRecord {
  return {
    id: row.id,
    tableId: row.table_id,
    version: row.version,
    properties: JSON.parse(row.properties) as Properties,
  };
}

type TableContext = {
  readonly db: DatabaseSync;
  readonly access: {
    readonly read: (userId: string, pageId: string) => void;
    readonly write: (userId: string, pageId: string) => void;
  };
  readonly tableFor: (pageId: string, tableId: string) => DataTable;
  readonly recordFor: (tableId: string, recordId: string) => DataRecord;
};

function createTableReadMethods(context: TableContext) {
  const { db, access, tableFor, recordFor } = context;
  return {
    listTables(userId: string, pageId: string): readonly DataTable[] {
      access.read(userId, pageId);
      return (
        db
          .prepare('SELECT * FROM data_tables WHERE page_id = ? ORDER BY rowid DESC LIMIT 100')
          .all(pageId) as unknown as TableRow[]
      ).map(asTable);
    },

    getRecord(userId: string, pageId: string, tableId: string, recordId: string): DataRecord {
      access.read(userId, pageId);
      tableFor(pageId, tableId);
      return recordFor(tableId, recordId);
    },
    createTable(userId: string, pageId: string, nameValue: string, schema: TableSchema): DataTable {
      access.write(userId, pageId);
      const name = nameValue.trim();
      if (name.length === 0 || name.length > 200) {
        fail('INVALID_TABLE', '数据表名称须为 1 至 200 个字符。');
      }
      schemaOf(schema);
      const table: DataTable = { id: randomUUID(), pageId, name, schema };
      db.prepare('INSERT INTO data_tables(id, page_id, name, schema) VALUES(?, ?, ?, ?)').run(
        table.id,
        pageId,
        name,
        JSON.stringify(schema),
      );
      return table;
    },

    getSchema(userId: string, pageId: string, tableId: string): TableSchema {
      access.read(userId, pageId);
      return tableFor(pageId, tableId).schema;
    },

    queryRecords(
      userId: string,
      pageId: string,
      tableId: string,
      limit = 50,
      afterId = '',
    ): readonly DataRecord[] {
      access.read(userId, pageId);
      tableFor(pageId, tableId);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        fail('INVALID_PAGE_SIZE', '每页最多读取 200 条记录。');
      }
      const rows = db
        .prepare('SELECT * FROM data_records WHERE table_id = ? AND id > ? ORDER BY id LIMIT ?')
        .all(tableId, afterId, limit) as unknown as RecordRow[];
      return rows.map(asRecord);
    },
  };
}

function createRecordWriteMethods(context: TableContext) {
  const { db, access, tableFor, recordFor } = context;
  return {
    addRecord(userId: string, pageId: string, tableId: string, properties: Properties): DataRecord {
      access.write(userId, pageId);
      const table = tableFor(pageId, tableId);
      propertiesOf(table.schema, properties);
      const count = db
        .prepare('SELECT COUNT(*) AS count FROM data_records WHERE table_id = ?')
        .get(tableId) as { count: number };
      if (count.count >= 10_000) {
        fail('TABLE_FULL', '数据表已达到 10,000 条记录上限。');
      }
      const serialized = JSON.stringify(properties);
      if (Buffer.byteLength(serialized) > 1024 * 1024) {
        fail('RECORD_TOO_LARGE', '单条记录不能超过 1 MB。');
      }
      const record: DataRecord = { id: randomUUID(), tableId, version: 1, properties };
      const fieldVersions = Object.fromEntries(Object.keys(properties).map((field) => [field, 1]));
      db.prepare(
        'INSERT INTO data_records(id, table_id, version, properties, field_versions) VALUES(?, ?, 1, ?, ?)',
      ).run(record.id, tableId, serialized, JSON.stringify(fieldVersions));
      return record;
    },

    updateRecord(
      userId: string,
      pageId: string,
      tableId: string,
      recordId: string,
      baseVersion: number,
      changes: Properties,
    ): DataRecord {
      access.write(userId, pageId);
      const table = tableFor(pageId, tableId);
      propertiesOf(table.schema, changes);
      const current = recordFor(tableId, recordId);
      const fields = Object.keys(changes);
      const stored = db
        .prepare('SELECT field_versions FROM data_records WHERE id = ? AND table_id = ?')
        .get(recordId, tableId) as { field_versions: string };
      const fieldVersions = JSON.parse(stored.field_versions) as Record<string, number>;
      if (
        fields.length === 0 ||
        baseVersion < 1 ||
        baseVersion > current.version ||
        fields.some((field) => (fieldVersions[field] ?? 1) > baseVersion)
      ) {
        fail('VERSION_CONFLICT', '记录已有新版本，请重新读取后再修改。');
      }
      const properties = { ...current.properties, ...changes };
      const serialized = JSON.stringify(properties);
      if (Buffer.byteLength(serialized) > 1024 * 1024) {
        fail('RECORD_TOO_LARGE', '单条记录不能超过 1 MB。');
      }
      const version = current.version + 1;
      const nextFieldVersions = {
        ...fieldVersions,
        ...Object.fromEntries(fields.map((field) => [field, version])),
      };
      const result = db
        .prepare(
          'UPDATE data_records SET version = ?, properties = ?, field_versions = ? WHERE id = ? AND table_id = ? AND version = ?',
        )
        .run(
          version,
          serialized,
          JSON.stringify(nextFieldVersions),
          recordId,
          tableId,
          current.version,
        );
      if (result.changes !== 1) {
        fail('VERSION_CONFLICT', '记录已有新版本，请重新读取后再修改。');
      }
      return { id: recordId, tableId, version, properties };
    },

    deleteRecord(
      userId: string,
      pageId: string,
      tableId: string,
      recordId: string,
      baseVersion: number,
    ): void {
      access.write(userId, pageId);
      tableFor(pageId, tableId);
      const result = db
        .prepare('DELETE FROM data_records WHERE id = ? AND table_id = ? AND version = ?')
        .run(recordId, tableId, baseVersion);
      if (result.changes !== 1) {
        fail('VERSION_CONFLICT', '记录已被修改或删除，请刷新后重试。');
      }
    },
  };
}

export function createTableStore(
  db: DatabaseSync,
  access: {
    readonly read: (userId: string, pageId: string) => void;
    readonly write: (userId: string, pageId: string) => void;
  },
) {
  db.exec(TABLE_SCHEMA);
  const columns = db.prepare('PRAGMA table_info(data_records)').all() as unknown as Array<{
    name: string;
  }>;
  if (!columns.some((column) => column.name === 'field_versions')) {
    db.exec("ALTER TABLE data_records ADD COLUMN field_versions TEXT NOT NULL DEFAULT '{}'");
    const oldRows = db
      .prepare('SELECT id, version, properties FROM data_records')
      .all() as unknown as RecordRow[];
    for (const row of oldRows) {
      const versions = Object.fromEntries(
        Object.keys(JSON.parse(row.properties) as Properties).map((field) => [field, row.version]),
      );
      db.prepare('UPDATE data_records SET field_versions = ? WHERE id = ?').run(
        JSON.stringify(versions),
        row.id,
      );
    }
  }
  const tableFor = (pageId: string, tableId: string): DataTable => {
    const row = db
      .prepare('SELECT * FROM data_tables WHERE id = ? AND page_id = ?')
      .get(tableId, pageId) as unknown as TableRow | undefined;
    return row === undefined ? fail('TABLE_FORBIDDEN', '此页面未绑定该数据表。') : asTable(row);
  };

  const recordFor = (tableId: string, recordId: string): DataRecord => {
    const row = db
      .prepare('SELECT * FROM data_records WHERE id = ? AND table_id = ?')
      .get(recordId, tableId) as unknown as RecordRow | undefined;
    return row === undefined ? fail('RECORD_MISSING', '记录不存在。') : asRecord(row);
  };

  const context: TableContext = { db, access, tableFor, recordFor };
  return Object.freeze({
    ...createTableReadMethods(context),
    ...createRecordWriteMethods(context),
  });
}
