/**
 * 「网络连接」状态行六档（`openspec/changes/topos-web-config-ui` design §2.2）与代理地址脱敏。
 *
 * 读运行时**同一个** `webSettingsOf(...)` 的结果（`proxySource` + `pacOnly`），再判生效地址是不是 undici
 * `ProxyAgent` 认的 http(s)。不另判来源与优先级——那只在 `config.ts` 一处。
 */
import type { WebSettings } from './config.js';
import type { NetworkStatusView, ProxyOrigin } from './settings-contract.js';

/** 一个代理地址拆成「协议头 / userinfo / 其余」。userinfo 取到**最后一个** `@` 为止（口令里可能有未转义的 `@` 与 `/`）。 */
function splitUserinfo(raw: string): {
  readonly prefix: string;
  readonly userinfo?: string;
  readonly rest: string;
} {
  const schemeEnd = raw.indexOf('://');
  const start = schemeEnd === -1 ? 0 : schemeEnd + 3;
  const at = raw.lastIndexOf('@');
  if (at < start) {
    return { prefix: raw, rest: '' };
  }
  return { prefix: raw.slice(0, start), userinfo: raw.slice(start, at), rest: raw.slice(at) };
}

const MASK = '***';

/**
 * 把代理地址里的 userinfo 整段换成 `***`。不靠 URL 解析：无协议头、口令里带 `@` 或 `/` 的写法 URL 解析
 * 不出或解析错，照样不能露口令。宁可多遮（路径里恰好有 `@` 时主机也被遮掉），不可少遮。
 */
export function maskProxyUrl(raw: string): string {
  const parts = splitUserinfo(raw);
  return parts.userinfo === undefined ? raw : `${parts.prefix}${MASK}${parts.rest}`;
}

/**
 * 用户在脱敏后的地址上只改了主机或端口、userinfo 仍是 `***` 时，把原来的 userinfo 接回去；
 * 原来没有 userinfo 时原样返回（`***` 就是用户填的）。
 */
export function restoreUserinfo(wanted: string, saved: string): string {
  const next = splitUserinfo(wanted);
  const before = splitUserinfo(saved);
  return next.userinfo === MASK && before.userinfo !== undefined
    ? `${next.prefix}${before.userinfo}${next.rest}`
    : wanted;
}

/** undici `ProxyAgent` 只认 http 与 https 两种代理地址。 */
export function isHttpProxyUrl(raw: string): boolean {
  try {
    const protocol = new URL(raw).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export function networkStatusOf(settings: WebSettings): NetworkStatusView {
  if (settings.proxySource === 'none') {
    return { kind: settings.pacOnly ? 'pac-only' : 'direct' };
  }
  const origin: ProxyOrigin = settings.proxySource;
  const addresses = [settings.proxy.httpsProxy, settings.proxy.httpProxy].flatMap((one) =>
    one === undefined ? [] : [one],
  );
  const invalid = addresses.find((one) => !isHttpProxyUrl(one));
  if (invalid !== undefined) {
    return { kind: 'invalid', proxy: maskProxyUrl(invalid), origin };
  }
  return { kind: origin, proxy: maskProxyUrl(addresses[0] ?? ''), origin };
}
