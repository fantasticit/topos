/**
 * 经浏览器级协议读写这份资料的 Cookie（导入登录状态用）。只依赖一个收发函数，不引入驱动库。
 *
 * 只属于一个主机的 Cookie 按地址写入、不带域：带了域，浏览器会把它当成对子域名也生效的域
 * Cookie，放宽了原来的范围。
 */
import { cookieKeyOf, type BrowserCookie } from './driver.js';

export type CdpSend = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

interface CookieParam {
  readonly name: string;
  readonly value: string;
  readonly url?: string;
  readonly domain?: string;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: BrowserCookie['sameSite'];
  readonly expires?: number;
}

export function cookieParamOf(cookie: BrowserCookie): CookieParam {
  const common = {
    name: cookie.name,
    value: cookie.value,
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
    ...(cookie.expires > 0 ? { expires: cookie.expires } : {}),
  };
  if (cookie.domain.startsWith('.')) {
    return { ...common, domain: cookie.domain };
  }
  const scheme = cookie.secure ? 'https' : 'http';
  return { ...common, url: `${scheme}://${cookie.domain}${cookie.path}` };
}

export async function cdpCookieKeys(send: CdpSend): Promise<ReadonlySet<string>> {
  const answer = (await send('Storage.getCookies')) as {
    cookies?: readonly { name: string; domain: string; path: string }[];
  };
  return new Set((answer.cookies ?? []).map(cookieKeyOf));
}

export async function cdpSetCookies(
  send: CdpSend,
  cookies: readonly BrowserCookie[],
): Promise<void> {
  await send('Storage.setCookies', { cookies: cookies.map(cookieParamOf) });
}
