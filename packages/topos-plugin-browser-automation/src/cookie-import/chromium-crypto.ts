/**
 * Chromium 系浏览器在 macOS 上的 Cookie 加密格式（U29）。纯函数，不碰文件与钥匙串。
 *
 * - 密钥：钥匙串里「<浏览器> Safe Storage」那一项的口令，经 PBKDF2-HMAC-SHA1（盐 `saltysalt`、
 *   1003 轮）派生出 16 字节的 AES-128 密钥。
 * - 密文：`v10` 前缀 + AES-128-CBC（IV 为 16 个空格，PKCS#7 填充）。
 * - Cookie 库的 `meta.version` 不低于 24 时，明文前 32 字节是该 Cookie 主机名的 SHA-256，
 *   核对一致后去掉；不一致即这一条不可信，丢弃。
 *
 * 解不开的条目一律丢弃，不抛错，也不把任何字节带进错误或日志。
 */
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto';

const SALT = 'saltysalt';
const ITERATIONS = 1003;
const KEY_BYTES = 16;
const IV = Buffer.alloc(16, 0x20);
const PREFIX = Buffer.from('v10');
const HOST_DIGEST_BYTES = 32;
/** 带主机名摘要的最低 Cookie 库版本。 */
export const HOST_DIGEST_VERSION = 24;

/** 由钥匙串口令派生解密密钥。调用方用完后应 `fill(0)`。 */
export function deriveCookieKey(password: Buffer): Buffer {
  return pbkdf2Sync(password, SALT, ITERATIONS, KEY_BYTES, 'sha1');
}

/**
 * 解一条 Cookie 的密文。`dbVersion` 是 Cookie 库 `meta` 表里的 `version`。解不开、前缀不认识、
 * 主机名摘要对不上时答 `undefined`。
 */
export function decryptCookieValue(
  encrypted: Uint8Array,
  key: Buffer,
  hostKey: string,
  dbVersion: number,
): string | undefined {
  const bytes = Buffer.from(encrypted);
  if (bytes.length <= PREFIX.length || !bytes.subarray(0, PREFIX.length).equals(PREFIX)) {
    return undefined;
  }
  let plain: Buffer;
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, IV);
    plain = Buffer.concat([decipher.update(bytes.subarray(PREFIX.length)), decipher.final()]);
  } catch {
    return undefined;
  }
  if (dbVersion >= HOST_DIGEST_VERSION) {
    const digest = createHash('sha256').update(hostKey).digest();
    if (plain.length < HOST_DIGEST_BYTES || !plain.subarray(0, HOST_DIGEST_BYTES).equals(digest)) {
      return undefined;
    }
    plain = plain.subarray(HOST_DIGEST_BYTES);
  }
  return plain.toString('utf8');
}
