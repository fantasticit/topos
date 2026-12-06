/**
 * 经浏览器级协议写 Cookie：只属于一个主机的不能变成对子域名也生效的域 Cookie。
 */
import { describe, expect, it } from 'vitest';
import { cdpCookieKeys, cdpSetCookies, cookieParamOf } from '@/kernel/cdp-cookies.js';
import type { BrowserCookie } from '@/kernel/driver.js';

const BASE: BrowserCookie = {
  name: 'sid',
  value: 'v',
  domain: 'a.test',
  path: '/app',
  expires: 1_900_000_000,
  secure: true,
  httpOnly: true,
  sameSite: 'Lax',
};

describe('写入参数', () => {
  it('主机 Cookie 按地址写、不带域；域 Cookie 带域、不带地址', () => {
    expect(cookieParamOf(BASE)).toEqual({
      name: 'sid',
      value: 'v',
      url: 'https://a.test/app',
      path: '/app',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
      expires: 1_900_000_000,
    });
    const domain = cookieParamOf({ ...BASE, domain: '.a.test', secure: false });
    expect(domain).toMatchObject({ domain: '.a.test', secure: false });
    expect(domain).not.toHaveProperty('url');
  });

  it('会话 Cookie 不带过期时间；非安全的主机 Cookie 用 http 地址', () => {
    const session = cookieParamOf({ ...BASE, expires: -1, secure: false });
    expect(session).not.toHaveProperty('expires');
    expect(session).toMatchObject({ url: 'http://a.test/app' });
  });

  it('读已有键、整批写入走浏览器级协议', async () => {
    const sent: [string, unknown][] = [];
    const send = async (method: string, params?: Record<string, unknown>) => {
      sent.push([method, params]);
      return { cookies: [{ name: 'sid', domain: '.a.test', path: '/' }] };
    };
    expect([...(await cdpCookieKeys(send))]).toEqual([JSON.stringify(['sid', '.a.test', '/'])]);
    await cdpSetCookies(send, [BASE]);
    expect(sent[1]).toEqual(['Storage.setCookies', { cookies: [cookieParamOf(BASE)] }]);
  });
});
