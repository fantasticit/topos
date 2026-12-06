/**
 * 读用户浏览器的 Cookie 库：只读不写。在临时目录里搭一份与 Chromium 同结构的资料，读完核对
 * 用户那边的文件逐字节不变、没有多出任何文件，副本也已删掉。
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readCookieDb } from '@/cookie-import/cookie-db.js';

// 测试工具会把 `node:sqlite` 改写成找不到的 `sqlite`，经 `createRequire` 取。
const { DatabaseSync } = createRequire(import.meta.url)(
  'node:sqlite',
) as typeof import('node:sqlite');

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function scratch(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'ba-cookie-db-'));
  dirs.push(dir);
  return dir;
}

/** 在 `dir` 建一份 Chromium 结构的 Cookie 库，写两行。 */
function createCookieDb(file: string, version: number) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE cookies(host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT,
      encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER,
      is_httponly INTEGER, samesite INTEGER);`);
  db.prepare("INSERT INTO meta VALUES('version', ?)").run(String(version));
  const insert = db.prepare('INSERT INTO cookies VALUES(?,?,?,?,?,?,?,?,?,?)');
  insert.run('.a.test', '', 'sid', '', Buffer.from('v10sealed'), '/', 0, 1, 1, 1);
  insert.run('b.test', 'https://top.test', 'part', 'plain', Buffer.alloc(0), '/x', 5, 0, 0, -1);
  db.close();
}

async function digestOf(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (current: string) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else {
        const info = await stat(full);
        out[path.relative(dir, full)] = `${createHash('sha256')
          .update(await readFile(full))
          .digest('hex')}@${String(info.mtimeMs)}`;
      }
    }
  };
  await walk(dir);
  return out;
}

describe('读 Cookie 库', () => {
  it('读最近使用的那份资料；用户的文件逐字节不变、不多文件，副本读完即删', async () => {
    const userData = await scratch();
    const plugin = await scratch();
    await writeFile(
      path.join(userData, 'Local State'),
      JSON.stringify({ profile: { last_used: 'Profile 1' } }),
    );
    await mkdir(path.join(userData, 'Profile 1', 'Network'), { recursive: true });
    await mkdir(path.join(userData, 'Default', 'Network'), { recursive: true });
    createCookieDb(path.join(userData, 'Profile 1', 'Network', 'Cookies'), 24);
    createCookieDb(path.join(userData, 'Default', 'Network', 'Cookies'), 7);
    const before = await digestOf(userData);

    const db = await readCookieDb(userData, path.join(plugin, 'import'));

    expect(db.version).toBe(24);
    expect(db.rows).toHaveLength(2);
    expect(db.rows[0]).toMatchObject({
      hostKey: '.a.test',
      name: 'sid',
      isSecure: true,
      isHttpOnly: true,
      sameSite: 1,
      topFrameSiteKey: '',
    });
    expect(Buffer.from(db.rows[0]!.encryptedValue).toString()).toBe('v10sealed');
    expect(db.rows[1]).toMatchObject({ topFrameSiteKey: 'https://top.test', value: 'plain' });
    expect(await digestOf(userData)).toEqual(before);
    expect(await readdir(path.join(plugin, 'import'))).toEqual([]);
  });

  it('最近使用的资料名想跳出资料根目录时不认，退回 Default；旧版位置也找得到', async () => {
    const userData = await scratch();
    const plugin = await scratch();
    await writeFile(
      path.join(userData, 'Local State'),
      JSON.stringify({ profile: { last_used: '../elsewhere' } }),
    );
    await mkdir(path.join(userData, 'Default'), { recursive: true });
    createCookieDb(path.join(userData, 'Default', 'Cookies'), 7);
    expect((await readCookieDb(userData, plugin)).version).toBe(7);
  });

  it('没有 Cookie 库时失败，副本目录同样删掉', async () => {
    const userData = await scratch();
    const plugin = await scratch();
    await expect(readCookieDb(userData, path.join(plugin, 'import'))).rejects.toThrow(
      'COOKIE_DB_NOT_FOUND',
    );
    expect(await readdir(path.join(plugin, 'import'))).toEqual([]);
  });
});
