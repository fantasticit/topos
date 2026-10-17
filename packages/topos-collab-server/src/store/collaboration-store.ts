import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';

import { CollaborationError } from './errors.js';
import { createInvitationStore } from './invitation-store.js';
import { createTableStore } from './table-store.js';
import { createVersionStore } from './version-store.js';

// Vite 5 的内建模块表尚不含 Node 24 的 sqlite；运行时由 Node 自己解析。
const { DatabaseSync } = createRequire(import.meta.url)(
  'node:sqlite',
) as typeof import('node:sqlite');

export type PageRole = 'owner' | 'editor' | 'reader';
export type PageFiles = Readonly<Record<string, string>>;
export type FileChanges = Readonly<Record<string, string | null>>;

export interface Account {
  readonly id: string;
  readonly email: string;
}

export interface Page {
  readonly id: string;
  readonly title: string;
  readonly version: number;
  readonly files: PageFiles;
}

export interface PageMember {
  readonly userId: string;
  readonly email: string;
  readonly role: PageRole;
}

export interface Comment {
  readonly id: string;
  readonly pageId: string;
  readonly nodeId: string;
  readonly authorId: string;
  readonly body: string;
  readonly resolved: boolean;
  readonly createdAt: number;
}

export { CollaborationError } from './errors.js';

interface AccountRow {
  id: string;
  email: string;
  password_hash: string;
  salt: string;
}

interface PageRow {
  id: string;
  title: string;
  version: number;
  files: string;
}

interface CommentRow {
  id: string;
  page_id: string;
  node_id: string;
  author_id: string;
  body: string;
  resolved: number;
  created_at: number;
}

function fail(code: string, message: string): never {
  throw new CollaborationError(code, message);
}

function emailOf(value: string): string {
  const email = value.trim().toLowerCase();
  if (
    email.length > 254 ||
    (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email) && !/^[^@\s]+@localhost$/u.test(email))
  ) {
    return fail('INVALID_EMAIL', '邮箱地址格式无效。');
  }
  return email;
}

function passwordHash(password: string, salt: string): Buffer {
  return scryptSync(password, salt, 64);
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function assertFileName(name: string): void {
  const parts = name.split('/');
  if (
    name.length === 0 ||
    name.length > 240 ||
    name.startsWith('/') ||
    name.includes('\\') ||
    name.includes('\0') ||
    parts.some((part) => part === '' || part === '.' || part === '..')
  ) {
    fail('INVALID_FILE', '页面文件名无效。');
  }
}

function assertFiles(files: PageFiles): void {
  const entries = Object.entries(files);
  if (entries.length === 0 || entries.length > 100 || typeof files['index.html'] !== 'string') {
    fail('INVALID_FILES', '页面必须包含 index.html，且最多包含 100 个文件。');
  }
  let bytes = 0;
  for (const [name, content] of entries) {
    assertFileName(name);
    if (typeof content !== 'string') {
      fail('INVALID_FILE', '页面文件内容必须是文本。');
    }
    bytes += Buffer.byteLength(content);
  }
  if (bytes > 10 * 1024 * 1024) {
    fail('PAGE_TOO_LARGE', '页面文件总大小超过 10 MB。');
  }
}

function asPage(row: PageRow): Page {
  return {
    id: row.id,
    title: row.title,
    version: row.version,
    files: JSON.parse(row.files) as PageFiles,
  };
}

function asComment(row: CommentRow): Comment {
  return {
    id: row.id,
    pageId: row.page_id,
    nodeId: row.node_id,
    authorId: row.author_id,
    body: row.body,
    resolved: row.resolved === 1,
    createdAt: row.created_at,
  };
}

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, salt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id), expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES accounts(id),
  version INTEGER NOT NULL, files TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS page_versions (
  page_id TEXT NOT NULL REFERENCES pages(id), version INTEGER NOT NULL, author_id TEXT NOT NULL,
  files TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(page_id, version)
);
CREATE TABLE IF NOT EXISTS members (
  page_id TEXT NOT NULL REFERENCES pages(id), user_id TEXT NOT NULL REFERENCES accounts(id),
  role TEXT NOT NULL CHECK(role IN ('owner','editor','reader')), PRIMARY KEY(page_id, user_id)
);
CREATE TABLE IF NOT EXISTS operations (
  page_id TEXT NOT NULL REFERENCES pages(id), operation_id TEXT NOT NULL, user_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL, result_version INTEGER NOT NULL, PRIMARY KEY(page_id, operation_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES pages(id), node_id TEXT NOT NULL,
  author_id TEXT NOT NULL REFERENCES accounts(id), body TEXT NOT NULL, resolved INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_by_page ON comments(page_id, created_at);
`;

type SqliteDatabase = InstanceType<typeof DatabaseSync>;

type StoreContext = {
  readonly transaction: <T>(run: () => T) => T;
  readonly account: (id: string) => Account;
  readonly role: (userId: string, pageId: string) => PageRole;
  readonly writable: (userId: string, pageId: string) => void;
  readonly owned: (userId: string, pageId: string) => void;
  readonly pageRow: (pageId: string) => PageRow;
};

function createIdentityMethods(db: SqliteDatabase) {
  return {
    createAccount(emailValue: string, password: string): Account {
      const email = emailOf(emailValue);
      if (password.length < 12) {
        fail('WEAK_PASSWORD', '口令至少需要 12 个字符。');
      }
      const id = randomUUID();
      const salt = randomBytes(16).toString('hex');
      try {
        db.prepare('INSERT INTO accounts(id, email, password_hash, salt) VALUES(?, ?, ?, ?)').run(
          id,
          email,
          passwordHash(password, salt).toString('hex'),
          salt,
        );
      } catch {
        fail('ACCOUNT_EXISTS', '此邮箱已注册。');
      }
      return { id, email };
    },

    login(emailValue: string, password: string): string {
      const email = emailOf(emailValue);
      const found = db.prepare('SELECT * FROM accounts WHERE email = ?').get(email) as
        AccountRow | undefined;
      const candidate = passwordHash(password, found?.salt ?? 'invalid-account-salt');
      if (
        found === undefined ||
        !timingSafeEqual(candidate, Buffer.from(found.password_hash, 'hex'))
      ) {
        fail('LOGIN_FAILED', '邮箱或口令不正确。');
      }
      const token = randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES(?, ?, ?)').run(
        tokenHash(token),
        found.id,
        Date.now() + 30 * 24 * 60 * 60 * 1000,
      );
      return token;
    },

    authenticate(token: string): string {
      const row = db
        .prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?')
        .get(tokenHash(token), Date.now()) as { user_id: string } | undefined;
      return row?.user_id ?? fail('SESSION_INVALID', '登录已失效，请重新登录。');
    },

    logout(token: string): void {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
    },
  };
}

function createPageMethods(db: SqliteDatabase, context: StoreContext) {
  const { account, role, owned, pageRow, transaction } = context;
  return {
    createPage(userId: string, titleValue: string, files: PageFiles): Page {
      account(userId);
      const title = titleValue.trim();
      if (title.length === 0 || title.length > 200) {
        fail('INVALID_TITLE', '页面标题须为 1 至 200 个字符。');
      }
      assertFiles(files);
      const id = randomUUID();
      transaction(() => {
        db.prepare(
          'INSERT INTO pages(id, title, owner_id, version, files) VALUES(?, ?, ?, 1, ?)',
        ).run(id, title, userId, JSON.stringify(files));
        db.prepare('INSERT INTO members(page_id, user_id, role) VALUES(?, ?, ?)').run(
          id,
          userId,
          'owner',
        );
        db.prepare(
          'INSERT INTO page_versions(page_id, version, author_id, files, created_at) VALUES(?, 1, ?, ?, ?)',
        ).run(id, userId, JSON.stringify(files), Date.now());
      });
      return { id, title, version: 1, files };
    },

    readPage(userId: string, pageId: string): Page {
      role(userId, pageId);
      return asPage(pageRow(pageId));
    },

    listPages(userId: string): readonly Page[] {
      account(userId);
      const rows = db
        .prepare(
          'SELECT p.id, p.title, p.version, p.files FROM pages p JOIN members m ON m.page_id = p.id WHERE m.user_id = ? ORDER BY p.rowid DESC LIMIT 200',
        )
        .all(userId) as unknown as PageRow[];
      return rows.map(asPage);
    },

    listMembers(userId: string, pageId: string): readonly PageMember[] {
      role(userId, pageId);
      return db
        .prepare(
          "SELECT m.user_id AS userId, a.email, m.role FROM members m JOIN accounts a ON a.id = m.user_id WHERE m.page_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, a.email",
        )
        .all(pageId) as unknown as PageMember[];
    },

    invite(
      ownerId: string,
      pageId: string,
      inviteeId: string,
      invitedRole: Exclude<PageRole, 'owner'>,
    ): void {
      owned(ownerId, pageId);
      account(inviteeId);
      if (invitedRole !== 'editor' && invitedRole !== 'reader') {
        fail('INVALID_ROLE', '邀请权限无效。');
      }
      db.prepare(
        'INSERT INTO members(page_id, user_id, role) VALUES(?, ?, ?) ON CONFLICT(page_id, user_id) DO UPDATE SET role = excluded.role WHERE role <> ?',
      ).run(pageId, inviteeId, invitedRole, 'owner');
    },

    revoke(ownerId: string, pageId: string, userId: string): void {
      owned(ownerId, pageId);
      if (ownerId === userId) {
        fail('OWNER_REQUIRED', '页面必须保留所有者。');
      }
      db.prepare('DELETE FROM members WHERE page_id = ? AND user_id = ?').run(pageId, userId);
    },
  };
}

function createCommitMethods(db: SqliteDatabase, context: StoreContext) {
  const { writable, pageRow, transaction } = context;
  return {
    commitPage(
      userId: string,
      pageId: string,
      baseVersion: number,
      operationId: string,
      changes: FileChanges,
    ): Page {
      writable(userId, pageId);
      if (operationId.length === 0 || operationId.length > 200) {
        fail('INVALID_OPERATION', '操作标识无效。');
      }
      return transaction(() => {
        const hash = createHash('sha256')
          .update(JSON.stringify({ userId, baseVersion, changes }))
          .digest('hex');
        const existing = db
          .prepare(
            'SELECT user_id, payload_hash, result_version FROM operations WHERE page_id = ? AND operation_id = ?',
          )
          .get(pageId, operationId) as
          { user_id: string; payload_hash: string; result_version: number } | undefined;
        if (existing !== undefined) {
          if (existing.user_id !== userId || existing.payload_hash !== hash) {
            fail('OPERATION_REUSED', '此操作标识已用于另一项修改。');
          }
          const prior = db
            .prepare(
              'SELECT p.id, p.title, v.version, v.files FROM page_versions v JOIN pages p ON p.id = v.page_id WHERE v.page_id = ? AND v.version = ?',
            )
            .get(pageId, existing.result_version) as unknown as PageRow | undefined;
          return asPage(prior ?? fail('VERSION_MISSING', '已提交的页面版本不可用。'));
        }
        const current = pageRow(pageId);
        if (current.version !== baseVersion) {
          fail('VERSION_CONFLICT', '页面已有新版本，请查看差异后重新提交。');
        }
        const files: Record<string, string> = { ...(JSON.parse(current.files) as PageFiles) };
        for (const [name, content] of Object.entries(changes)) {
          assertFileName(name);
          if (content === null) {
            delete files[name];
          } else {
            files[name] = content;
          }
        }
        assertFiles(files);
        const version = current.version + 1;
        const serialized = JSON.stringify(files);
        db.prepare('UPDATE pages SET version = ?, files = ? WHERE id = ?').run(
          version,
          serialized,
          pageId,
        );
        db.prepare(
          'INSERT INTO page_versions(page_id, version, author_id, files, created_at) VALUES(?, ?, ?, ?, ?)',
        ).run(pageId, version, userId, serialized, Date.now());
        db.prepare(
          'INSERT INTO operations(page_id, operation_id, user_id, payload_hash, result_version) VALUES(?, ?, ?, ?, ?)',
        ).run(pageId, operationId, userId, hash, version);
        return { id: pageId, title: current.title, version, files };
      });
    },
  };
}

function createCommentMethods(db: SqliteDatabase, context: StoreContext) {
  const { role, writable } = context;
  return {
    addComment(userId: string, pageId: string, nodeId: string, bodyValue: string): Comment {
      role(userId, pageId);
      const body = bodyValue.trim();
      if (nodeId.length === 0 || nodeId.length > 200 || body.length === 0 || body.length > 10_000) {
        fail('INVALID_COMMENT', '评论内容或位置无效。');
      }
      const comment: Comment = {
        id: randomUUID(),
        pageId,
        nodeId,
        authorId: userId,
        body,
        resolved: false,
        createdAt: Date.now(),
      };
      db.prepare(
        'INSERT INTO comments(id, page_id, node_id, author_id, body, resolved, created_at) VALUES(?, ?, ?, ?, ?, 0, ?)',
      ).run(comment.id, pageId, nodeId, userId, body, comment.createdAt);
      return comment;
    },

    comments(userId: string, pageId: string): readonly Comment[] {
      role(userId, pageId);
      return (
        db
          .prepare('SELECT * FROM comments WHERE page_id = ? ORDER BY created_at, id')
          .all(pageId) as unknown as CommentRow[]
      ).map(asComment);
    },

    resolveComment(userId: string, pageId: string, commentId: string): void {
      writable(userId, pageId);
      const result = db
        .prepare('UPDATE comments SET resolved = 1 WHERE id = ? AND page_id = ?')
        .run(commentId, pageId);
      if (result.changes === 0) {
        fail('COMMENT_MISSING', '评论不存在。');
      }
    },
  };
}

export function createCollaborationStore(filename: string) {
  const db = new DatabaseSync(filename);
  db.exec(SCHEMA);
  const transaction = <T>(run: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };

  const account = (id: string): Account => {
    const row = db.prepare('SELECT id, email FROM accounts WHERE id = ?').get(id) as
      Account | undefined;
    return row ?? fail('ACCOUNT_MISSING', '账号不存在。');
  };

  const role = (userId: string, pageId: string): PageRole => {
    const row = db
      .prepare('SELECT role FROM members WHERE page_id = ? AND user_id = ?')
      .get(pageId, userId) as { role: PageRole } | undefined;
    return row?.role ?? fail('PAGE_FORBIDDEN', '您没有访问此页面的权限。');
  };

  const writable = (userId: string, pageId: string): void => {
    if (role(userId, pageId) === 'reader') {
      fail('PAGE_READ_ONLY', '此页面为只读，请联系所有者获取编辑权限。');
    }
  };

  const owned = (userId: string, pageId: string): void => {
    if (role(userId, pageId) !== 'owner') {
      fail('PAGE_OWNER_REQUIRED', '只有页面所有者可以管理成员。');
    }
  };

  const pageRow = (pageId: string): PageRow => {
    const row = db
      .prepare('SELECT id, title, version, files FROM pages WHERE id = ?')
      .get(pageId) as PageRow | undefined;
    return row ?? fail('PAGE_MISSING', '页面不存在。');
  };

  const context: StoreContext = { transaction, account, role, writable, owned, pageRow };
  const tables = createTableStore(db, { read: role, write: writable });
  const invitations = createInvitationStore(db, owned, account);
  const versions = createVersionStore(db, role, (pageId) => pageRow(pageId).title);
  return Object.freeze({
    ...createIdentityMethods(db),
    ...createPageMethods(db, context),
    ...createCommitMethods(db, context),
    ...createCommentMethods(db, context),
    ...tables,
    ...invitations,
    ...versions,
    close: () => db.close(),
  });
}
