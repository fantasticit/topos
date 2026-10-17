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
