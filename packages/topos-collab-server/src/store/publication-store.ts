import type { DatabaseSync } from 'node:sqlite';

import type { Page } from './collaboration-store.js';
import { CollaborationError } from './errors.js';

export interface PagePublication {
  readonly version: number;
  readonly authorId: string;
  readonly createdAt: number;
}

interface PublicationRow {
  readonly version: number;
  readonly author_id: string;
  readonly created_at: number;
}

export function createPublicationStore(
  db: DatabaseSync,
  access: {
    readonly read: (userId: string, pageId: string) => void;
    readonly own: (userId: string, pageId: string) => void;
    readonly version: (pageId: string) => number;
    readonly readVersion: (userId: string, pageId: string, version: number) => Page;
    readonly transaction: <T>(run: () => T) => T;
  },
) {
  db.exec(`CREATE TABLE IF NOT EXISTS page_publications (
    page_id TEXT NOT NULL REFERENCES pages(id), version INTEGER NOT NULL,
    author_id TEXT NOT NULL REFERENCES accounts(id), created_at INTEGER NOT NULL,
    PRIMARY KEY(page_id, version)
  )`);
  return {
    publishPage(userId: string, pageId: string, baseVersion: number): PagePublication {
      access.own(userId, pageId);
      return access.transaction(() => {
        if (access.version(pageId) !== baseVersion) {
          throw new CollaborationError('VERSION_CONFLICT', '页面已有新版本，请确认后再发布。');
        }
        const createdAt = Date.now();
        db.prepare(
          'INSERT OR IGNORE INTO page_publications(page_id, version, author_id, created_at) VALUES(?, ?, ?, ?)',
        ).run(pageId, baseVersion, userId, createdAt);
        const row = db
          .prepare(
            'SELECT version, author_id, created_at FROM page_publications WHERE page_id = ? AND version = ?',
          )
          .get(pageId, baseVersion) as unknown as PublicationRow;
        return { version: row.version, authorId: row.author_id, createdAt: row.created_at };
      });
    },
    listPublications(userId: string, pageId: string): readonly PagePublication[] {
      access.read(userId, pageId);
      const rows = db
        .prepare(
          'SELECT version, author_id, created_at FROM page_publications WHERE page_id = ? ORDER BY version DESC LIMIT 200',
        )
        .all(pageId) as unknown as PublicationRow[];
      return rows.map((row) => ({
        version: row.version,
        authorId: row.author_id,
        createdAt: row.created_at,
      }));
    },
    readPublishedPage(userId: string, pageId: string): Page {
      const latest = this.listPublications(userId, pageId)[0];
      if (latest === undefined) {
        throw new CollaborationError('PAGE_NOT_PUBLISHED', '此页面尚未发布。');
      }
      return access.readVersion(userId, pageId, latest.version);
    },
  };
}
