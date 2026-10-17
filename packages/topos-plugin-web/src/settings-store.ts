/**
 * 配置页两节在用户配置 `extensions["topos.web"]` 里的读、校验与写回（纯函数，control 在 `settings-control.ts`）。
 *
 * - 读出的代理地址口令一律脱敏；保存时若该项仍是脱敏值（用户没改），保留原值（design §2.2）。
 * - 校验任一项不过即整页不落盘（S-WEB-05）。「不经代理的地址」没有代理地址时拒收：`config.ts` 在没有地址时
 *   整组作废，保存了也静默不生效。
 * - 只写本插件命名空间里配置页管的那几个键；`search.provider` 等其余键原样保留。值回到缺省即删键，
 *   命名空间空了连命名空间一起删，不留空对象。
 */
import type { SystemConfig } from '@topos/core';

import { configuredProxy } from './config.js';
import { isHttpProxyUrl, maskProxyUrl, restoreUserinfo } from './network-status.js';
import type { WebSettingsForm, WebSettingsRejection } from './settings-contract.js';
import { WEB_NAMESPACE } from './types.js';

type Json = Record<string, unknown>;

function recordOf(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? { ...(value as Json) }
    : {};
}

function nonBlank(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export function webSectionOf(config: SystemConfig): Json {
  return recordOf(config.extensions?.[WEB_NAMESPACE]);
}

/** 已保存的代理地址原文（未脱敏）；只在 control 内部用来比对「用户是否改过」。 */
function savedProxyOf(section: Json): string | null {
  return configuredProxy(section.proxy)?.httpProxy ?? null;
}

function savedNoProxyOf(section: Json): readonly string[] {
  const list = recordOf(section.proxy).noProxy;
  return Array.isArray(list) ? list.flatMap((one) => nonBlank(one) ?? []) : [];
}

/** 已保存的值 → 表单（代理口令已脱敏）。 */
export function webFormOf(section: Json): WebSettingsForm {
  const search = recordOf(section.search);
  const proxy = savedProxyOf(section);
  return {
    endpoint: nonBlank(search.baseUrl),
    allowOtherChannel: search.allowNonDeepseekChannel === true,
    proxy: proxy === null ? null : maskProxyUrl(proxy),
    noProxy: savedNoProxyOf(section),
    allowFakeIp: recordOf(section.fetch).allowFakeIp === true,
  };
}

/** 用户填的脱敏值没改动时换回原值；只改了主机或端口、口令处仍是 `***` 时接回原口令。 */
export function effectiveProxyOf(wanted: string | null, section: Json): string | null {
  const saved = savedProxyOf(section);
  if (saved === null || wanted === null) {
    return wanted;
  }
  return wanted === maskProxyUrl(saved) ? saved : restoreUserinfo(wanted, saved);
}

function isHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

/** 逐项校验；全部通过返回 `undefined`。 */
export function rejectionOf(form: WebSettingsForm): WebSettingsRejection | undefined {
  const rejection: WebSettingsRejection = {
    ...(form.endpoint !== null && !isHttpsUrl(form.endpoint)
      ? { endpoint: 'endpoint-not-https' as const }
      : {}),
    ...(form.proxy !== null && !isHttpProxyUrl(form.proxy)
      ? { proxy: 'proxy-not-http' as const }
      : {}),
    ...(form.proxy === null && form.noProxy.length > 0
      ? { noProxy: 'no-proxy-without-proxy' as const }
      : {}),
  };
  return Object.keys(rejection).length === 0 ? undefined : rejection;
}

function setOrDelete(target: Json, key: string, value: unknown): void {
  if (value === undefined) {
    delete target[key];
  } else {
    target[key] = value;
  }
}

function withSection(config: SystemConfig, section: Json): SystemConfig {
  const extensions = { ...(config.extensions ?? {}) };
  setOrDelete(extensions, WEB_NAMESPACE, Object.keys(section).length === 0 ? undefined : section);
  return { ...config, extensions };
}

function nested(section: Json, key: string, apply: (inner: Json) => void): void {
  const inner = recordOf(section[key]);
  apply(inner);
  setOrDelete(section, key, Object.keys(inner).length === 0 ? undefined : inner);
}

/** 没有例外表时写成地址串，有例外表时写成 `{ url, noProxy }`（两种形状 `config.ts` 都认）。 */
function proxyValueOf(form: WebSettingsForm): unknown {
  if (form.proxy === null) {
    return undefined;
  }
  return form.noProxy.length === 0 ? form.proxy : { url: form.proxy, noProxy: [...form.noProxy] };
}

/** 把一份**已校验、代理地址已换回原值**的表单写进配置。 */
export function withWebForm(config: SystemConfig, form: WebSettingsForm): SystemConfig {
  const section = webSectionOf(config);
  setOrDelete(section, 'proxy', proxyValueOf(form));
  nested(section, 'search', (search) => {
    setOrDelete(search, 'baseUrl', form.endpoint ?? undefined);
    setOrDelete(search, 'allowNonDeepseekChannel', form.allowOtherChannel ? true : undefined);
  });
  nested(section, 'fetch', (fetch) => {
    setOrDelete(fetch, 'allowFakeIp', form.allowFakeIp ? true : undefined);
  });
  return withSection(config, section);
}

/** 「恢复默认搜索服务」：删掉 `search.provider`。 */
export function withoutSearchProvider(config: SystemConfig): SystemConfig {
  const section = webSectionOf(config);
  nested(section, 'search', (search) => {
    delete search.provider;
  });
  return withSection(config, section);
}
