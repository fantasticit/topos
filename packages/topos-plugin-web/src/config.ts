/**
 * 本插件的配置：用户写在 `config.json` 的 `extensions["topos.web"]` 里，运行时由
 * `runtime.ts` 的运行贡献读出、连同代理环境变量一起放进本轮配置口袋的同一个键。
 *
 * ```json
 * { "search": { "provider": "deepseek", "baseUrl": "…" }, "fetch": { "allowFakeIp": false } }
 * ```
 *
 * 全部可缺省。形状不对的字段按缺省处理，不报错——一份写坏的配置不该让抓取整块消失。
 */
import { proxySettingsOf, type ProxySettings } from './route.js';
import { WEB_NAMESPACE } from './types.js';

export interface WebSettings {
  readonly searchProvider: string;
  readonly searchBaseUrl?: string | undefined;
  readonly allowFakeIp: boolean;
  readonly proxy: ProxySettings;
}

type Json = Readonly<Record<string, unknown>>;

function recordOf(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

/** 用户配置 + 环境变量 → 本轮设置。 */
export function webSettingsOf(
  userConfig: unknown,
  env: Readonly<Record<string, string | undefined>>,
): WebSettings {
  const config = recordOf(userConfig);
  const search = recordOf(config.search);
  const fetch = recordOf(config.fetch);
  const baseUrl =
    typeof search.baseUrl === 'string' && search.baseUrl.trim() !== ''
      ? search.baseUrl.trim()
      : undefined;
  return {
    searchProvider:
      typeof search.provider === 'string' && search.provider.trim() !== ''
        ? search.provider.trim()
        : 'deepseek',
    ...(baseUrl === undefined ? {} : { searchBaseUrl: baseUrl }),
    allowFakeIp: fetch.allowFakeIp === true,
    proxy: proxySettingsOf(env),
  };
}

/** 从本轮配置口袋取设置；运行贡献没跑（老装配、单测）时按缺省与空环境。 */
export function webSettingsFromExtensions(
  extensions: Readonly<Record<string, unknown>> | undefined,
): WebSettings {
  const candidate = extensions?.[WEB_NAMESPACE];
  if (isWebSettings(candidate)) {
    return candidate;
  }
  return webSettingsOf(undefined, {});
}

function isWebSettings(value: unknown): value is WebSettings {
  const record = recordOf(value);
  return (
    typeof record.searchProvider === 'string' &&
    typeof record.allowFakeIp === 'boolean' &&
    typeof record.proxy === 'object' &&
    record.proxy !== null
  );
}
