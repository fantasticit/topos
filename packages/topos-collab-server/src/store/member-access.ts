import type { DatabaseSync } from 'node:sqlite';

export function revokeMember(
  db: DatabaseSync,
  transaction: <T>(run: () => T) => T,
  pageId: string,
  userId: string,
  email: string,
): void {
  transaction(() => {
    db.prepare('DELETE FROM members WHERE page_id = ? AND user_id = ?').run(pageId, userId);
    db.prepare('DELETE FROM invitations WHERE page_id = ? AND email = ?').run(pageId, email);
  });
}

export function grantMember(
  db: DatabaseSync,
  transaction: <T>(run: () => T) => T,
  pageId: string,
  userId: string,
  email: string,
  role: 'editor' | 'reader',
): void {
  transaction(() => {
    db.prepare(
      'INSERT INTO members(page_id, user_id, role) VALUES(?, ?, ?) ON CONFLICT(page_id, user_id) DO UPDATE SET role = excluded.role WHERE role <> ?',
    ).run(pageId, userId, role, 'owner');
    db.prepare('DELETE FROM invitations WHERE page_id = ? AND email = ?').run(pageId, email);
  });
}
