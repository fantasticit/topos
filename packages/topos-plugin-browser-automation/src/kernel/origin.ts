/** 站点 = 协议加主机加端口。只有 http / https 页面有站点。 */
import { BrowserKernelError } from './errors.js';

const WEB_PROTOCOLS = new Set(['http:', 'https:']);

function parse(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

export function httpOriginOf(url: string): string | null {
  const parsed = parse(url);
  return parsed !== undefined && WEB_PROTOCOLS.has(parsed.protocol) ? parsed.origin : null;
}

/** 内核只肯导航到 http / https 地址；本地文件、浏览器内部页与脚本地址一律拒绝。 */
export function requireHttpUrl(url: string): string {
  const parsed = parse(url);
  if (parsed === undefined || !WEB_PROTOCOLS.has(parsed.protocol)) {
    throw new BrowserKernelError('BROWSER_URL_INVALID');
  }
  return parsed.href;
}
