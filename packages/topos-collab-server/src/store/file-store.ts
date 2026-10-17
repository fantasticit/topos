import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { CollaborationError } from './errors.js';

type Db = DatabaseSync;
type Kind = 'file' | 'folder';
type Conflict = 'error' | 'replace' | 'keepBoth' | 'skip';
type Sort = 'name' | 'modified' | 'size';

interface FileRow {
  id: string;
  owner_id: string;
  parent_id: string | null;
  name: string;
  kind: Kind;
  media_type: string | null;
  size: number;
  version: number;
  favorite: number;
  created_at: number;
  updated_at: number;
}

export interface StoredFile {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly kind: Kind;
  readonly mediaType: string | null;
  readonly size: number;
  readonly version: number;
  readonly favorite: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface FileListOptions {
  readonly parentId?: string | null;
  readonly query?: string;
  readonly kind?: Kind;
  readonly favoriteOnly?: boolean;
  readonly sort?: Sort;
  readonly descending?: boolean;
  readonly page?: number;
  readonly pageSize?: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS library_files (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  parent_id TEXT REFERENCES library_files(id) ON DELETE CASCADE,
  parent_key TEXT NOT NULL,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('file','folder')),
  media_type TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner_id, parent_key, normalized_name)
);
CREATE INDEX IF NOT EXISTS library_files_parent ON library_files(owner_id, parent_key);
CREATE TABLE IF NOT EXISTS library_file_versions (
  file_id TEXT NOT NULL REFERENCES library_files(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  author_id TEXT NOT NULL REFERENCES accounts(id),
  media_type TEXT NOT NULL,
  content BLOB NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(file_id, version)
);
`;

function fail(code: string, message: string): never {
  throw new CollaborationError(code, message);
}

function nameOf(value: string): string {
  const name = value.trim();
  if (
    name.length === 0 ||
    name.length > 255 ||
    name === '.' ||
    name === '..' ||
    /[\\/]/u.test(name) ||
    [...name].some((character) => {
      const point = character.codePointAt(0) ?? 0;
      return point < 32 || point === 127;
    })
  ) {
    fail('INVALID_FILE_NAME', '文件名称无效，请使用不含路径符号的名称。');
  }
  return name;
}

function mediaTypeOf(value: string): string {
  if (value.length === 0 || value.length > 128 || !/^[\x20-\x7e]+$/u.test(value)) {
    fail('INVALID_MEDIA_TYPE', '文件类型无效。');
  }
  return value;
}

function contentOf(data: string): Buffer {
  if (data.length > 12 * 1024 * 1024) {
    fail('INVALID_FILE_CONTENT', '文件内容无效或超过 8 MB，请选择较小的文件。');
  }
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > 8 * 1024 * 1024 || bytes.toString('base64') !== data) {
    fail('INVALID_FILE_CONTENT', '文件内容无效或超过 8 MB，请选择较小的文件。');
  }
  return bytes;
}

function asFile(row: FileRow): StoredFile {
  return {
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    kind: row.kind,
    mediaType: row.media_type,
    size: row.size,
    version: row.version,
    favorite: row.favorite === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function createFileHelpers(db: Db) {
  const row = (ownerId: string, id: string): FileRow => {
    const found = db
      .prepare('SELECT * FROM library_files WHERE id = ? AND owner_id = ?')
      .get(id, ownerId) as FileRow | undefined;
    return found ?? fail('FILE_MISSING', '文件不存在或您无权访问。');
  };
  const parent = (ownerId: string, parentId: string | null): void => {
    if (parentId !== null && row(ownerId, parentId).kind !== 'folder') {
      fail('FOLDER_REQUIRED', '目标位置不是文件夹。');
    }
  };
  const sibling = (ownerId: string, parentId: string | null, name: string): FileRow | undefined =>
    db
      .prepare(
        'SELECT * FROM library_files WHERE owner_id = ? AND parent_key = ? AND normalized_name = ?',
      )
      .get(ownerId, parentId ?? '', name.toLowerCase()) as FileRow | undefined;
  const insert = (
    ownerId: string,
    parentId: string | null,
    name: string,
    kind: Kind,
    mediaType: string | null,
    bytes: Buffer | null,
  ): StoredFile => {
    const id = randomUUID();
    const now = Date.now();
    db.prepare(
      'INSERT INTO library_files(id, owner_id, parent_id, parent_key, name, normalized_name, kind, media_type, size, version, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      id,
      ownerId,
      parentId,
      parentId ?? '',
      name,
      name.toLowerCase(),
      kind,
      mediaType,
      bytes?.length ?? 0,
      bytes === null ? 0 : 1,
      now,
      now,
    );
    if (bytes !== null && mediaType !== null) {
      db.prepare(
        'INSERT INTO library_file_versions(file_id, version, author_id, media_type, content, size, created_at) VALUES(?, 1, ?, ?, ?, ?, ?)',
      ).run(id, ownerId, mediaType, bytes, bytes.length, now);
    }
    return asFile(row(ownerId, id));
  };
  const uniqueName = (ownerId: string, parentId: string | null, name: string): string => {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : '';
    for (let suffix = 2; suffix < 10_000; suffix += 1) {
      const candidate = `${stem} (${suffix})${extension}`;
      if (candidate.length <= 255 && sibling(ownerId, parentId, candidate) === undefined) {
        return candidate;
      }
    }
    return fail('FILE_NAME_CONFLICT', '无法生成不重复的文件名，请先整理目标文件夹。');
  };
  const appendVersion = (
    ownerId: string,
    file: FileRow,
    mediaType: string,
    bytes: Buffer,
  ): StoredFile => {
    const version = file.version + 1;
    const now = Date.now();
    db.prepare(
      'UPDATE library_files SET media_type = ?, size = ?, version = ?, updated_at = ? WHERE id = ?',
    ).run(mediaType, bytes.length, version, now, file.id);
    db.prepare(
      'INSERT INTO library_file_versions(file_id, version, author_id, media_type, content, size, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)',
    ).run(file.id, version, ownerId, mediaType, bytes, bytes.length, now);
    return asFile(row(ownerId, file.id));
  };
  return { row, parent, sibling, insert, uniqueName, appendVersion };
}

type Helpers = ReturnType<typeof createFileHelpers>;

function fileListFilter(ownerId: string, options: FileListOptions, parent: Helpers['parent']) {
  const conditions = ['owner_id = ?'];
  const values: Array<string | number> = [ownerId];
  const query = options.query?.trim() ?? '';
  if (query === '') {
    const parentId = options.parentId ?? null;
    parent(ownerId, parentId);
    conditions.push('parent_key = ?');
    values.push(parentId ?? '');
  } else {
    conditions.push("name LIKE ? ESCAPE '\\'");
    values.push(`%${query.replace(/[\\%_]/gu, '\\$&')}%`);
  }
  if (options.kind !== undefined) {
    if (options.kind !== 'file' && options.kind !== 'folder') {
      fail('INVALID_KIND', '文件类型筛选无效。');
    }
    conditions.push('kind = ?');
    values.push(options.kind);
  }
  if (options.favoriteOnly) {
    conditions.push('favorite = 1');
  }
  return { where: conditions.join(' AND '), values };
}

function createReadMethods(db: Db, helpers: Helpers) {
  const { row, parent } = helpers;
  return {
    readFile(ownerId: string, id: string): StoredFile {
      return asFile(row(ownerId, id));
    },
    listFiles(ownerId: string, options: FileListOptions = {}) {
      const page = options.page ?? 1;
      const pageSize = options.pageSize ?? 50;
      if (
        !Number.isInteger(page) ||
        page < 1 ||
        page > 100_000 ||
        !Number.isInteger(pageSize) ||
        pageSize < 1 ||
        pageSize > 100
      ) {
        fail('INVALID_PAGE', '分页参数无效。');
      }
      const { where, values } = fileListFilter(ownerId, options, parent);
      const sort: Record<Sort, string> = {
        name: 'normalized_name',
        modified: 'updated_at',
        size: 'size',
      };
      const order = sort[options.sort ?? 'modified'];
      if (order === undefined) {
        fail('INVALID_SORT', '排序方式无效。');
      }
      const direction = options.descending === false ? 'ASC' : 'DESC';
      const total = (
        db.prepare(`SELECT COUNT(*) AS total FROM library_files WHERE ${where}`).get(...values) as {
          total: number;
        }
      ).total;
      const rows = db
        .prepare(
          `SELECT * FROM library_files WHERE ${where} ORDER BY kind DESC, ${order} ${direction}, id ASC LIMIT ? OFFSET ?`,
        )
        .all(...values, pageSize, (page - 1) * pageSize) as unknown as FileRow[];
      return { items: rows.map(asFile), total, page, pageSize };
    },
  };
}

function createWriteMethods(db: Db, transaction: <T>(run: () => T) => T, helpers: Helpers) {
  const { row, parent, sibling, insert, uniqueName, appendVersion } = helpers;
  return {
    createFolder(ownerId: string, parentId: string | null, rawName: string): StoredFile {
      return transaction(() => {
        parent(ownerId, parentId);
        const name = nameOf(rawName);
        if (sibling(ownerId, parentId, name) !== undefined) {
          fail('FILE_NAME_CONFLICT', '目标文件夹已有同名项目。');
        }
        return insert(ownerId, parentId, name, 'folder', null, null);
      });
    },
    uploadFile(
      ownerId: string,
      parentId: string | null,
      rawName: string,
      rawMediaType: string,
      data: string,
      conflict: Conflict,
    ): StoredFile {
      const bytes = contentOf(data);
      const mediaType = mediaTypeOf(rawMediaType);
      return transaction(() => {
        parent(ownerId, parentId);
        let name = nameOf(rawName);
        const existing = sibling(ownerId, parentId, name);
        if (existing !== undefined) {
          if (conflict === 'skip') {
            return asFile(existing);
          }
          if (conflict === 'replace' && existing.kind === 'file') {
            return appendVersion(ownerId, existing, mediaType, bytes);
          }
          if (conflict === 'keepBoth') {
            name = uniqueName(ownerId, parentId, name);
          } else {
            fail('FILE_NAME_CONFLICT', '目标文件夹已有同名项目，请选择保留两个或替换。');
          }
        }
        if (!['error', 'replace', 'keepBoth', 'skip'].includes(conflict)) {
          fail('INVALID_CONFLICT', '同名文件处理方式无效。');
        }
        return insert(ownerId, parentId, name, 'file', mediaType, bytes);
      });
    },
    updateFile(
      ownerId: string,
      id: string,
      change: {
        readonly name?: string;
        readonly parentId?: string | null;
        readonly favorite?: boolean;
      },
    ): StoredFile {
      return transaction(() => {
        const current = row(ownerId, id);
        const parentId = change.parentId === undefined ? current.parent_id : change.parentId;
        parent(ownerId, parentId);
        if (current.kind === 'folder' && parentId !== current.parent_id) {
          let ancestor = parentId;
          while (ancestor !== null) {
            if (ancestor === id) {
              fail('FOLDER_CYCLE', '不能将文件夹移入自身或其子文件夹。');
            }
            ancestor = row(ownerId, ancestor).parent_id;
          }
        }
        const name = change.name === undefined ? current.name : nameOf(change.name);
        const found = sibling(ownerId, parentId, name);
        if (found !== undefined && found.id !== id) {
          fail('FILE_NAME_CONFLICT', '目标文件夹已有同名项目。');
        }
        if (change.favorite !== undefined && typeof change.favorite !== 'boolean') {
          fail('INVALID_FAVORITE', '收藏状态无效。');
        }
        db.prepare(
          'UPDATE library_files SET parent_id = ?, parent_key = ?, name = ?, normalized_name = ?, favorite = ?, updated_at = ? WHERE id = ?',
        ).run(
          parentId,
          parentId ?? '',
          name,
          name.toLowerCase(),
          change.favorite === undefined ? current.favorite : Number(change.favorite),
          Date.now(),
          id,
        );
        return asFile(row(ownerId, id));
      });
    },
    deleteFile(ownerId: string, id: string): void {
      transaction(() => {
        row(ownerId, id);
        db.prepare('DELETE FROM library_files WHERE id = ? AND owner_id = ?').run(id, ownerId);
      });
    },
  };
}

function createVersionMethods(db: Db, transaction: <T>(run: () => T) => T, helpers: Helpers) {
  const { row, appendVersion } = helpers;
  return {
    fileVersions(ownerId: string, id: string) {
      const current = row(ownerId, id);
      if (current.kind !== 'file') {
        fail('FILE_REQUIRED', '请选择文件查看版本。');
      }
      return db
        .prepare(
          'SELECT version, author_id AS authorId, media_type AS mediaType, size, created_at AS createdAt FROM library_file_versions WHERE file_id = ? ORDER BY version DESC',
        )
        .all(id) as Array<{
        version: number;
        authorId: string;
        mediaType: string;
        size: number;
        createdAt: number;
      }>;
    },
    fileContent(ownerId: string, id: string, version?: number) {
      const current = row(ownerId, id);
      if (current.kind !== 'file') {
        fail('FILE_REQUIRED', '请选择文件下载。');
      }
      const selected = version ?? current.version;
      const found = db
        .prepare(
          'SELECT content, media_type, size FROM library_file_versions WHERE file_id = ? AND version = ?',
        )
        .get(id, selected) as { content: Buffer; media_type: string; size: number } | undefined;
      if (found === undefined) {
        fail('VERSION_MISSING', '文件版本不存在。');
      }
      return {
        id,
        name: current.name,
        version: selected,
        mediaType: found.media_type,
        size: found.size,
        data: Buffer.from(found.content).toString('base64'),
      };
    },
    restoreFile(ownerId: string, id: string, version: number): StoredFile {
      return transaction(() => {
        const current = row(ownerId, id);
        if (current.kind !== 'file') {
          fail('FILE_REQUIRED', '请选择文件恢复版本。');
        }
        const found = db
          .prepare(
            'SELECT content, media_type FROM library_file_versions WHERE file_id = ? AND version = ?',
          )
          .get(id, version) as { content: Buffer; media_type: string } | undefined;
        if (found === undefined) {
          fail('VERSION_MISSING', '文件版本不存在。');
        }
        return appendVersion(ownerId, current, found.media_type, Buffer.from(found.content));
      });
    },
  };
}

export function createFileStore(db: Db, transaction: <T>(run: () => T) => T) {
  db.exec(SCHEMA);
  const helpers = createFileHelpers(db);
  return Object.freeze({
    ...createReadMethods(db, helpers),
    ...createWriteMethods(db, transaction, helpers),
    ...createVersionMethods(db, transaction, helpers),
  });
}
