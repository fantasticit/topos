/**
 * 本插件的配置：用户写在 `config.json` 的 `extensions["topos.web"]` 里，运行时由
 * `runtime.ts` 的运行贡献读出、连同代理设置一起放进本轮配置口袋的同一个键。
 *
 * ```json
 * {
 *   "proxy": { "url": "http://127.0.0.1:7890", "noProxy": ["localhost"] },
 *   "search": { "provider": "deepseek", "baseUrl": "https://…", "allowNonDeepseekChannel": false },
 *   "fetch": { "allowFakeIp": false }
 * }
 * ```
 *
 * `proxy` 也可以直接写成一个地址串。全部可缺省。形状不对的字段按缺省处理，不报错——一份
 * 写坏的配置不该让抓取整块消失。
 *
 * **代理的优先级：插件配置显式值 > 环境变量 > 系统设置**（`system-proxy.ts`）。取第一个给出
 * 了代理地址的来源，整组（含例外表）都用它的，不跨来源拼。
 */
import { proxySettingsOf, type ProxySettings } from './route.js';
import type { SystemProxy } from './system-proxy.js';
import { WEB_NAMESPACE } from './types.js';

export type ProxySource = 'config' | 'env' | 'system' | 'none';

export interface WebSettings {
  readonly searchProvider: string;
  readonly searchBaseUrl?: string | undefined;
  /** 网页搜索绑的不是 DeepSeek 渠道时，用户显式确认把该渠道的密钥发往 `searchBaseUrl`。 */
  readonly allowNonDeepseekChannel: boolean;
  readonly allowFakeIp: boolean;
  readonly proxy: ProxySettings;
  readonly proxySource: ProxySource;
  /** 系统只配了自动代理配置脚本（PAC）、别处都没有代理地址。 */
  readonly pacOnly: boolean;
}

type Json = Readonly<Record<string, unknown>>;

const NO_PROXY: ProxySettings = { noProxy: [] };

function recordOf(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 插件配置里的 `proxy`：一个地址串，或 `{ url, noProxy }`。没给地址返回 `undefined`。 */
export function configuredProxy(value: unknown): ProxySettings | undefined {
  const record = recordOf(value);
  const url = nonBlank(value) ?? nonBlank(record.url);
  if (url === undefined) {
    return undefined;
  }
  const noProxy = Array.isArray(record.noProxy)
    ? record.noProxy.flatMap((one) => nonBlank(one)?.toLowerCase() ?? [])
    : [];
  return { httpProxy: url, httpsProxy: url, noProxy };
}

function hasProxy(settings: ProxySettings): boolean {
  return settings.httpProxy !== undefined || settings.httpsProxy !== undefined;
}

/** 插件配置与环境变量都没给代理时，才需要去读系统设置。 */
export function needsSystemProxy(
  userConfig: unknown,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return (
    configuredProxy(recordOf(userConfig).proxy) === undefined && !hasProxy(proxySettingsOf(env))
  );
}

function proxyOf(
  userConfig: Json,
  env: Readonly<Record<string, string | undefined>>,
  system: SystemProxy,
): Pick<WebSettings, 'proxy' | 'proxySource' | 'pacOnly'> {
  const configured = configuredProxy(userConfig.proxy);
  if (configured !== undefined) {
    return { proxy: configured, proxySource: 'config', pacOnly: false };
  }
  const fromEnv = proxySettingsOf(env);
  if (hasProxy(fromEnv)) {
    return { proxy: fromEnv, proxySource: 'env', pacOnly: false };
  }
  if (system.kind === 'proxy') {
    return { proxy: system.settings, proxySource: 'system', pacOnly: false };
  }
  return { proxy: NO_PROXY, proxySource: 'none', pacOnly: system.kind === 'pac' };
}

/** 用户配置 + 环境变量 + 系统代理 → 本轮设置。 */
export function webSettingsOf(
  userConfig: unknown,
  env: Readonly<Record<string, string | undefined>>,
  system: SystemProxy = { kind: 'none' },
): WebSettings {
  const config = recordOf(userConfig);
  const search = recordOf(config.search);
  const fetch = recordOf(config.fetch);
  const baseUrl = nonBlank(search.baseUrl);
  return {
    searchProvider: nonBlank(search.provider) ?? 'deepseek',
    ...(baseUrl === undefined ? {} : { searchBaseUrl: baseUrl }),
    allowNonDeepseekChannel: search.allowNonDeepseekChannel === true,
    allowFakeIp: fetch.allowFakeIp === true,
    ...proxyOf(config, env, system),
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
    typeof record.pacOnly === 'boolean' &&
    typeof record.proxy === 'object' &&
    record.proxy !== null
  );
}
