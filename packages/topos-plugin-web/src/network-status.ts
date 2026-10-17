/**
 * 「网络连接」状态行六档（`openspec/changes/topos-web-config-ui` design §2.2）与代理地址脱敏。
 *
 * 读运行时**同一个** `webSettingsOf(...)` 的结果（`proxySource` + `pacOnly`），再判生效地址是不是 undici
 * `ProxyAgent` 认的 http(s)。不另判来源与优先级——那只在 `config.ts` 一处。
 */
import type { WebSettings } from './config.js';
import type { NetworkStatusView, ProxyOrigin } from './settings-contract.js';

const USERINFO = /^([a-z][a-z0-9+.-]*:\/\/|[^@/\s]*\s)?[^@/\s]*@/iu;

/** 把代理地址里的 userinfo 换成 `***@`。解析不了的串按字面替换，同样不露口令。 */
export function maskProxyUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.username !== '' || url.password !== '') {
      return raw.replace(USERINFO, (_whole, scheme: string | undefined) => `${scheme ?? ''}***@`);
    }
    return raw;
  } catch {
    return raw.replace(USERINFO, (_whole, scheme: string | undefined) => `${scheme ?? ''}***@`);
  }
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
