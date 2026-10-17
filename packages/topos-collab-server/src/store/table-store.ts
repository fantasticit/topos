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
}

const TABLE_SCHEMA = `
CREATE TABLE IF NOT EXISTS data_tables (
  id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES pages(id), name TEXT NOT NULL, schema TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS data_records (
  id TEXT PRIMARY KEY, table_id TEXT NOT NULL REFERENCES data_tables(id), version INTEGER NOT NULL,
  properties TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS records_by_table ON data_records(table_id, id);
`;

function fail(code: string, message: string): never {
  throw new CollaborationError(code, message);
}

function schemaOf(value: TableSchema): void {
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

function propertiesOf(schema: TableSchema, properties: Properties): void {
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
    if (kind === 'text' && typeof content !== 'string') {
      fail('INVALID_PROPERTY', '文本字段须为字符串。');
    }
    if (kind === 'number' && (typeof content !== 'number' || !Number.isFinite(content))) {
      fail('INVALID_PROPERTY', '数字字段须为有限数值。');
    }
    if (kind === 'checkbox' && typeof content !== 'boolean') {
      fail('INVALID_PROPERTY', '勾选字段须为布尔值。');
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
  const { db, access, tableFor } = context;
  return {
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
      db.prepare(
        'INSERT INTO data_records(id, table_id, version, properties) VALUES(?, ?, 1, ?)',
      ).run(record.id, tableId, serialized);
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
      if (current.version !== baseVersion) {
        fail('VERSION_CONFLICT', '记录已有新版本，请重新读取后再修改。');
      }
      const properties = { ...current.properties, ...changes };
      const serialized = JSON.stringify(properties);
      if (Buffer.byteLength(serialized) > 1024 * 1024) {
        fail('RECORD_TOO_LARGE', '单条记录不能超过 1 MB。');
      }
      const version = current.version + 1;
      const result = db
        .prepare(
          'UPDATE data_records SET version = ?, properties = ? WHERE id = ? AND table_id = ? AND version = ?',
        )
        .run(version, serialized, recordId, tableId, baseVersion);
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
