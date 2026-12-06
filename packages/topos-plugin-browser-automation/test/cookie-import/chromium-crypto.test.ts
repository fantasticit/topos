/**
 * macOS 上 Chromium 系浏览器的 Cookie 密文：用同一套参数在用例里加密，再看实现能否解回来，
 * 以及解不开、被篡改、主机名对不上时是否一律丢弃而不抛错。
 */
import { createCipheriv, createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptCookieValue, deriveCookieKey } from '@/cookie-import/chromium-crypto.js';

const PASSWORD = Buffer.from('safe-storage-secret');
const KEY = deriveCookieKey(Buffer.from(PASSWORD));

function encrypt(plain: Buffer, key = KEY): Uint8Array {
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
  return Buffer.concat([Buffer.from('v10'), cipher.update(plain), cipher.final()]);
}

const withDigest = (host: string, value: string) =>
  Buffer.concat([createHash('sha256').update(host).digest(), Buffer.from(value)]);

describe('Cookie 解密', () => {
  it('派生密钥是 16 字节且只取决于口令', () => {
    expect(KEY).toHaveLength(16);
    expect(deriveCookieKey(Buffer.from(PASSWORD)).equals(KEY)).toBe(true);
    expect(deriveCookieKey(Buffer.from('other')).equals(KEY)).toBe(false);
  });

  it('旧版库：解出原文', () => {
    expect(decryptCookieValue(encrypt(Buffer.from('sid=1')), KEY, '.a.test', 23)).toBe('sid=1');
  });

  it('新版库：核对并去掉主机名摘要；摘要对不上（换了主机）丢弃', () => {
    const sealed = encrypt(withDigest('.a.test', 'token'));
    expect(decryptCookieValue(sealed, KEY, '.a.test', 24)).toBe('token');
    expect(decryptCookieValue(sealed, KEY, '.b.test', 24)).toBeUndefined();
  });

  it('前缀不认识、密钥不对、密文被截断都丢弃，不抛错', () => {
    const sealed = encrypt(Buffer.from('value'));
    const v11 = Buffer.from(sealed);
    v11.write('v11', 0);
    expect(decryptCookieValue(v11, KEY, 'a.test', 23)).toBeUndefined();
    expect(
      decryptCookieValue(sealed, deriveCookieKey(Buffer.from('wrong')), 'a.test', 23),
    ).not.toBe('value');
    expect(decryptCookieValue(sealed.subarray(0, 10), KEY, 'a.test', 23)).toBeUndefined();
    expect(decryptCookieValue(new Uint8Array(), KEY, 'a.test', 23)).toBeUndefined();
  });
});
