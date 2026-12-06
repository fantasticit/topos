/**
 * 从一个日常浏览器收集可导入的 Cookie（U29）：读库、取钥匙串口令、解密、整形。
 *
 * - 跳过已过期的、分区的（只在某个顶层站点下生效，写进来会扩大范围）与解不开的条目。
 * - 口令与派生出的密钥用完即清零；解出的值只交还调用方，不写日志，任何失败都只带错误码。
 */
import type { BrowserCookie } from '../kernel/driver.js';
import { decryptCookieValue, deriveCookieKey } from './chromium-crypto.js';
import type { CookieDb, CookieRow } from './cookie-db.js';
import type { ReadKeychain } from './keychain.js';
import type { ImportSource } from './sources.js';

/** 1601-01-01 到 1970-01-01 的秒数。 */
const WINDOWS_EPOCH_OFFSET_S = 11_644_473_600;

export interface CollectDeps {
  readonly readDb: (userDataDir: string, scratchDir: string) => Promise<CookieDb>;
  readonly readKeychain: ReadKeychain;
  /** 当前时刻（Unix 毫秒）。 */
  readonly now: () => number;
}

function sameSiteOf(row: CookieRow): BrowserCookie['sameSite'] {
  if (row.sameSite === 2) {
    return 'Strict';
  }
  // `None` 必须带 Secure，否则浏览器不收；不带的按浏览器对未指定的处理，当作 `Lax`。
  return row.sameSite === 0 && row.isSecure ? 'None' : 'Lax';
}

/** Unix 秒；会话 Cookie 为 -1。 */
function expiresOf(row: CookieRow): number {
  return row.expiresUtc === 0
    ? -1
    : Math.floor(row.expiresUtc / 1_000_000) - WINDOWS_EPOCH_OFFSET_S;
}

function cookieOf(row: CookieRow, key: Buffer, version: number, nowS: number): BrowserCookie[] {
  const expires = expiresOf(row);
  if (row.topFrameSiteKey !== '' || row.hostKey === '' || (expires !== -1 && expires <= nowS)) {
    return [];
  }
  const value =
    row.value !== ''
      ? row.value
      : decryptCookieValue(row.encryptedValue, key, row.hostKey, version);
  if (value === undefined || (row.name === '' && value === '')) {
    return [];
  }
  return [
    {
      name: row.name,
      value,
      domain: row.hostKey,
      path: row.path === '' ? '/' : row.path,
      expires,
      secure: row.isSecure,
      httpOnly: row.isHttpOnly,
      sameSite: sameSiteOf(row),
    },
  ];
}

export async function collectCookies(
  source: ImportSource,
  scratchDir: string,
  deps: CollectDeps,
): Promise<readonly BrowserCookie[]> {
  const db = await deps.readDb(source.userDataDir, scratchDir);
  const password = await deps.readKeychain(source.keychainService, source.keychainAccount);
  const key = deriveCookieKey(password);
  password.fill(0);
  try {
    const nowS = Math.floor(deps.now() / 1000);
    return db.rows.flatMap((row) => cookieOf(row, key, db.version, nowS));
  } finally {
    key.fill(0);
  }
}

/** 这批 Cookie 涉及几个网站：按主机名计（域 Cookie 去掉开头的点）。 */
export function siteCountOf(cookies: readonly BrowserCookie[]): number {
  return new Set(cookies.map((cookie) => cookie.domain.replace(/^\./u, '').toLowerCase())).size;
}
