import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { CollaborationError } from './errors.js';

export interface Invitation {
  readonly id: string;
  readonly pageId: string;
  readonly email: string;
  readonly role: 'editor' | 'reader';
}

interface InvitationRow {
  readonly id: string;
  readonly page_id: string;
  readonly email: string;
  readonly role: 'editor' | 'reader';
}

export function createInvitationStore(
  db: DatabaseSync,
  owned: (userId: string, pageId: string) => void,
  account: (userId: string) => { readonly email: string },
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES pages(id),
      email TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('editor','reader')),
      UNIQUE(page_id, email)
    );
    CREATE INDEX IF NOT EXISTS invitations_by_email ON invitations(email);
  `);
  return {
    inviteEmail(
      ownerId: string,
      pageId: string,
      emailValue: string,
      role: 'editor' | 'reader',
    ): Invitation {
      owned(ownerId, pageId);
      const email = emailValue.trim().toLowerCase();
      if (
        email.length > 254 ||
        (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email) && !/^[^@\s]+@localhost$/u.test(email))
      ) {
        throw new CollaborationError('INVALID_EMAIL', '邮箱地址格式无效。');
      }
      if (role !== 'editor' && role !== 'reader') {
        throw new CollaborationError('INVALID_ROLE', '邀请权限无效。');
      }
      const id = randomUUID();
      db.prepare(
        'INSERT INTO invitations(id, page_id, email, role) VALUES(?, ?, ?, ?) ON CONFLICT(page_id, email) DO UPDATE SET role = excluded.role',
      ).run(id, pageId, email, role);
      const row = db
        .prepare('SELECT * FROM invitations WHERE page_id = ? AND email = ?')
        .get(pageId, email) as unknown as InvitationRow;
      return { id: row.id, pageId: row.page_id, email: row.email, role: row.role };
    },

    pendingInvitations(userId: string): readonly Invitation[] {
      const email = account(userId).email;
      const rows = db
        .prepare('SELECT * FROM invitations WHERE email = ? ORDER BY rowid DESC LIMIT 200')
        .all(email) as unknown as InvitationRow[];
      return rows.map((row) => ({
        id: row.id,
        pageId: row.page_id,
        email: row.email,
        role: row.role,
      }));
    },

    pageInvitations(ownerId: string, pageId: string): readonly Invitation[] {
      owned(ownerId, pageId);
      const rows = db
        .prepare('SELECT * FROM invitations WHERE page_id = ? ORDER BY rowid DESC LIMIT 200')
        .all(pageId) as unknown as InvitationRow[];
      return rows.map((row) => ({
        id: row.id,
        pageId: row.page_id,
        email: row.email,
        role: row.role,
      }));
    },

    revokeInvitation(ownerId: string, pageId: string, invitationId: string): void {
      owned(ownerId, pageId);
      const result = db
        .prepare('DELETE FROM invitations WHERE id = ? AND page_id = ?')
        .run(invitationId, pageId);
      if (result.changes === 0) {
        throw new CollaborationError('INVITATION_MISSING', '邀请不存在或已失效。');
      }
    },

    acceptInvitation(userId: string, invitationId: string): string {
      const email = account(userId).email;
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = db
          .prepare('SELECT * FROM invitations WHERE id = ? AND email = ?')
          .get(invitationId, email) as unknown as InvitationRow | undefined;
        if (row === undefined) {
          throw new CollaborationError('INVITATION_MISSING', '邀请不存在或已失效。');
        }
        db.prepare(
          'INSERT INTO members(page_id, user_id, role) VALUES(?, ?, ?) ON CONFLICT(page_id, user_id) DO UPDATE SET role = excluded.role WHERE role <> ?',
        ).run(row.page_id, userId, row.role, 'owner');
        db.prepare('DELETE FROM invitations WHERE id = ?').run(invitationId);
        db.exec('COMMIT');
        return row.page_id;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
