/**
 * 读用户日常浏览器的 Cookie 库（U29）。**只读，绝不改写用户的文件**：
 *
 * - 读的范围只有两样：资料根目录下的 `Local State`（找出最近使用的那份资料），以及那份资料的
 *   Cookie 库（`Network/Cookies`，旧版本在资料目录下直接放 `Cookies`），连同它旁边的
 *   `-wal` / `-journal`。不读历史、密码、书签或任何别的文件。
 * - Cookie 库先原样复制到本插件自己数据目录下的临时目录，再打开那份副本；用户的那份从不被
 *   打开，SQLite 也就不会在它旁边建任何文件。副本读完即删。
 * - 浏览器开着时库文件可能还没写全，读到的是它上次落盘的样子；所以界面提示先关掉它。
 */
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

/** Cookie 表里本功能用到的列；值未解密。 */
export interface CookieRow {
  readonly hostKey: string;
  readonly name: string;
  readonly value: string;
  readonly encryptedValue: Uint8Array;
  readonly path: string;
  /** 自 1601-01-01 起的微秒数；0 表示会话 Cookie。 */
  readonly expiresUtc: number;
  readonly isSecure: boolean;
  readonly isHttpOnly: boolean;
  /** -1 未指定，0 None，1 Lax，2 Strict。 */
  readonly sameSite: number;
  /** 分区 Cookie 的顶层站点；不分区为空串。 */
  readonly topFrameSiteKey: string;
}

export interface CookieDb {
  readonly version: number;
  readonly rows: readonly CookieRow[];
}

/** 最近使用的那份资料的子目录名；读不到就用 `Default`。 */
async function lastUsedProfile(userDataDir: string): Promise<string> {
  try {
    const state = JSON.parse(await readFile(path.join(userDataDir, 'Local State'), 'utf8')) as {
      profile?: { last_used?: unknown };
    };
    const last = state.profile?.last_used;
    // 只认一层目录名：不许借它跳出资料根目录。
    return typeof last === 'string' && last !== '' && path.basename(last) === last
      ? last
      : 'Default';
  } catch {
    return 'Default';
  }
}

async function copyIfPresent(from: string, to: string): Promise<boolean> {
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

/** 把 Cookie 库连同日志文件复制进 `workDir`，答副本路径；找不到库时抛错。 */
async function copyCookieDb(userDataDir: string, workDir: string): Promise<string> {
  const profileDir = path.join(userDataDir, await lastUsedProfile(userDataDir));
  const copy = path.join(workDir, 'Cookies');
  for (const candidate of [
    path.join(profileDir, 'Network', 'Cookies'),
    path.join(profileDir, 'Cookies'),
  ]) {
    if (await copyIfPresent(candidate, copy)) {
      for (const suffix of ['-wal', '-journal']) {
        await copyIfPresent(`${candidate}${suffix}`, `${copy}${suffix}`);
      }
      return copy;
    }
  }
  throw new Error('COOKIE_DB_NOT_FOUND');
}

type Row = Record<string, unknown>;

function rowOf(raw: Row): CookieRow {
  return {
    hostKey: String(raw.host_key ?? ''),
    name: String(raw.name ?? ''),
    value: String(raw.value ?? ''),
    encryptedValue:
      raw.encrypted_value instanceof Uint8Array ? raw.encrypted_value : new Uint8Array(),
    path: String(raw.path ?? '/'),
    expiresUtc: Number(raw.expires_utc ?? 0),
    isSecure: Number(raw.is_secure ?? 0) === 1,
    isHttpOnly: Number(raw.is_httponly ?? 0) === 1,
    sameSite: Number(raw.samesite ?? -1),
    topFrameSiteKey: String(raw.top_frame_site_key ?? ''),
  };
}

/**
 * Node 自带的 SQLite（22.13 起无需开关）。按需加载：运行时没有它时只是这次导入失败。经
 * `createRequire` 取，免得打包与测试工具把 `node:` 前缀改写掉。
 */
function sqlite(): typeof import('node:sqlite') {
  return createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
}

async function readCopy(file: string): Promise<CookieDb> {
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(file);
  try {
    const meta = db.prepare("SELECT value FROM meta WHERE key = 'version'").get() as
      Row | undefined;
    const columns = new Set(
      (db.prepare('PRAGMA table_info(cookies)').all() as Row[]).map((one) => String(one.name)),
    );
    const partition = columns.has('top_frame_site_key') ? ', top_frame_site_key' : '';
    const rows = db
      .prepare(
        `SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite${partition} FROM cookies`,
      )
      .all() as Row[];
    return { version: Number(meta?.value ?? 0), rows: rows.map(rowOf) };
  } finally {
    db.close();
  }
}

/**
 * 读 `userDataDir` 里最近使用的那份资料的 Cookie 库。`scratchDir` 是本插件自己的数据目录下
 * 的一处，副本放在它之下的一个新子目录里，读完连同子目录一起删掉。
 */
export async function readCookieDb(userDataDir: string, scratchDir: string): Promise<CookieDb> {
  const workDir = path.join(scratchDir, randomUUID());
  await mkdir(workDir, { recursive: true, mode: 0o700 });
  try {
    return await readCopy(await copyCookieDb(userDataDir, workDir));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
