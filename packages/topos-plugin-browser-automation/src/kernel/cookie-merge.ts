/**
 * 把导入的 Cookie 并进这份资料：**不覆盖已有的**——同名、同域、同路径的那一条这份资料里已有，
 * 就保留现有的、不写导入的（用户在这个浏览器里自己登录过的状态优先）。
 *
 * 先整批写；整批被拒时逐条再写一遍，个别不被接受的（例如浏览器不认的组合）跳过，不连累别的。
 */
import { cookieKeyOf, type BrowserCookie, type DriverBrowser } from './driver.js';

/** 写进去了的那些。 */
export async function mergeCookies(
  browser: Pick<DriverBrowser, 'cookieKeys' | 'setCookies'>,
  cookies: readonly BrowserCookie[],
): Promise<readonly BrowserCookie[]> {
  const existing = await browser.cookieKeys();
  const fresh = cookies.filter((cookie) => !existing.has(cookieKeyOf(cookie)));
  if (fresh.length === 0) {
    return [];
  }
  try {
    await browser.setCookies(fresh);
    return fresh;
  } catch {
    const accepted: BrowserCookie[] = [];
    for (const cookie of fresh) {
      try {
        await browser.setCookies([cookie]);
        accepted.push(cookie);
      } catch {
        // 这一条不被接受：跳过。不记录内容。
      }
    }
    return accepted;
  }
}
