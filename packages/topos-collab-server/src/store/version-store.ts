import type { DatabaseSync } from 'node:sqlite';

import type { Page, PageFiles } from './collaboration-store.js';
import { CollaborationError } from './errors.js';

export interface PageVersion {
  readonly version: number;
  readonly authorId: string;
  readonly createdAt: number;
}

interface VersionRow {
  readonly version: number;
  readonly author_id: string;
  readonly created_at: number;
  readonly files: string;
}

export function createVersionStore(
  db: DatabaseSync,
  authorize: (userId: string, pageId: string) => void,
  titleOf: (pageId: string) => string,
) {
  return {
    listVersions(userId: string, pageId: string): readonly PageVersion[] {
      authorize(userId, pageId);
      const rows = db
        .prepare(
          'SELECT version, author_id, created_at, files FROM page_versions WHERE page_id = ? ORDER BY version DESC LIMIT 200',
        )
        .all(pageId) as unknown as VersionRow[];
      return rows.map((row) => ({
        version: row.version,
        authorId: row.author_id,
        createdAt: row.created_at,
      }));
    },

    readVersion(userId: string, pageId: string, version: number): Page {
      authorize(userId, pageId);
      const row = db
        .prepare(
          'SELECT version, author_id, created_at, files FROM page_versions WHERE page_id = ? AND version = ?',
        )
        .get(pageId, version) as unknown as VersionRow | undefined;
      if (row === undefined) {
        throw new CollaborationError('VERSION_MISSING', '页面版本不存在。');
      }
      return {
        id: pageId,
        title: titleOf(pageId),
        version: row.version,
        files: JSON.parse(row.files) as PageFiles,
      };
    },
  };
}
