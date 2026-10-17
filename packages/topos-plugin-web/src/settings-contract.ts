/**
 * 「网页访问」配置页（`openspec/changes/topos-web-config-ui` S-WEB-02 ～ 07）的界面与 control 共用的契约。
 * **浏览器可用**：不 import 任何 `node:` 内置与运行时模块，界面包与 control 两边都引它。
 */

/** 插件页「配置」二级页：`slot: settings` + `settingsPlacement: plugin`（清单里同一份）。 */
export const WEB_SETTINGS_SURFACE = Object.freeze({
  id: 'web-settings',
  capabilityId: 'web',
  title: '网页访问',
  icon: 'link',
});

export const WEB_SETTINGS_READ_METHOD = 'web.settings.read';
export const WEB_SETTINGS_SAVE_METHOD = 'web.settings.save';
/** 删掉手改出来的、不认识的搜索服务商（S-WEB-06「服务商无法识别」一档的按钮）。 */
export const WEB_SETTINGS_RESET_PROVIDER_METHOD = 'web.settings.reset-provider';
export const WEB_SETTINGS_METHODS = [
  WEB_SETTINGS_READ_METHOD,
  WEB_SETTINGS_SAVE_METHOD,
  WEB_SETTINGS_RESET_PROVIDER_METHOD,
] as const;

/**
 * 「搜索服务」状态行十档（design §2.2）。判据只在 `search-status.ts` 一处，由 `searchServiceOf` 的结论细分。
 */
export const SEARCH_STATUS_KINDS = [
  'unbound',
  'provider-unknown',
  'credential-missing',
  'endpoint-invalid-deepseek',
  'endpoint-invalid-other',
  'channel-unsupported',
  'confirm-required',
  'ready-default',
  'ready-override',
  'ready-other-channel',
] as const;
export type SearchStatusKind = (typeof SEARCH_STATUS_KINDS)[number];

/** 「网络连接」状态行六档（design §2.2）。 */
export const NETWORK_STATUS_KINDS = [
  'direct',
  'config',
  'env',
  'system',
  'pac-only',
  'invalid',
] as const;
export type NetworkStatusKind = (typeof NETWORK_STATUS_KINDS)[number];

/** 代理地址来自哪一层。 */
export type ProxyOrigin = 'config' | 'env' | 'system';

export interface SearchStatusView {
  readonly kind: SearchStatusKind;
  /** 为网页搜索指定的模型档案的显示名；未指定时缺省。 */
  readonly profileName?: string | undefined;
  /** 该档案所在渠道的显示名。 */
  readonly channelName?: string | undefined;
  /** 可用三档：搜索请求发往的主机（含非缺省端口）。 */
  readonly endpointHost?: string | undefined;
  /** 所绑渠道是不是 DeepSeek：决定端点说明的写法与确认框出不出现。 */
  readonly deepSeekChannel: boolean;
}

export interface NetworkStatusView {
  readonly kind: NetworkStatusKind;
  /** 经代理三档与无效档：代理地址，**口令已脱敏**。 */
  readonly proxy?: string | undefined;
  /** 经代理三档与无效档：地址来自哪一层。 */
  readonly origin?: ProxyOrigin | undefined;
}

/** 两节可编辑的字段：读出时是已保存的值，保存时是用户填的值。 */
export interface WebSettingsForm {
  /** 搜索端点覆盖；未填为 `null`。 */
  readonly endpoint: string | null;
  /** 允许把非 DeepSeek 渠道的密钥发往上面的端点。 */
  readonly allowOtherChannel: boolean;
  /** 本插件配置里的代理地址（读出时口令已脱敏）；未填为 `null`。 */
  readonly proxy: string | null;
  readonly noProxy: readonly string[];
  readonly allowFakeIp: boolean;
}

export interface WebSettingsView {
  readonly search: SearchStatusView;
  readonly network: NetworkStatusView;
  readonly form: WebSettingsForm;
}

/** 保存时逐项校验的问题。任一项有问题即整页不落盘（S-WEB-05）。 */
export type WebSettingsFieldProblem =
  'endpoint-not-https' | 'proxy-not-http' | 'no-proxy-without-proxy';

export interface WebSettingsRejection {
  readonly endpoint?: 'endpoint-not-https' | undefined;
  readonly proxy?: 'proxy-not-http' | undefined;
  readonly noProxy?: 'no-proxy-without-proxy' | undefined;
}

export interface WebSettingsSaveResult extends WebSettingsView {
  /** 这次没有写入的原因；写入了则缺省。 */
  readonly rejected?: WebSettingsRejection | undefined;
}

type Json = Readonly<Record<string, unknown>>;

function recordOf(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function oneOf<T extends string>(values: readonly T[], value: unknown): T | undefined {
  return values.find((one) => one === value);
}

function optional<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

function searchOf(value: unknown): SearchStatusView {
  const raw = recordOf(value);
  return {
    kind: oneOf(SEARCH_STATUS_KINDS, raw.kind) ?? 'unbound',
    ...optional('profileName', textOf(raw.profileName)),
    ...optional('channelName', textOf(raw.channelName)),
    ...optional('endpointHost', textOf(raw.endpointHost)),
    deepSeekChannel: raw.deepSeekChannel === true,
  };
}

function networkOf(value: unknown): NetworkStatusView {
  const raw = recordOf(value);
  return {
    kind: oneOf(NETWORK_STATUS_KINDS, raw.kind) ?? 'direct',
    ...optional('proxy', textOf(raw.proxy)),
    ...optional('origin', oneOf<ProxyOrigin>(['config', 'env', 'system'], raw.origin)),
  };
}

function formOf(value: unknown): WebSettingsForm {
  const raw = recordOf(value);
  return {
    endpoint: textOf(raw.endpoint) ?? null,
    allowOtherChannel: raw.allowOtherChannel === true,
    proxy: textOf(raw.proxy) ?? null,
    noProxy: Array.isArray(raw.noProxy) ? raw.noProxy.flatMap((one) => textOf(one) ?? []) : [],
    allowFakeIp: raw.allowFakeIp === true,
  };
}

function rejectionOf(value: unknown): WebSettingsRejection | undefined {
  const raw = recordOf(value);
  const rejection: WebSettingsRejection = {
    ...optional('endpoint', oneOf(['endpoint-not-https'] as const, raw.endpoint)),
    ...optional('proxy', oneOf(['proxy-not-http'] as const, raw.proxy)),
    ...optional('noProxy', oneOf(['no-proxy-without-proxy'] as const, raw.noProxy)),
  };
  return Object.keys(rejection).length === 0 ? undefined : rejection;
}

/** 界面这一侧对 control 答复的解码：认不出的字段一律丢掉。 */
export function webSettingsResultOf(value: unknown): WebSettingsSaveResult {
  const raw = recordOf(value);
  return {
    search: searchOf(raw.search),
    network: networkOf(raw.network),
    form: formOf(raw.form),
    ...optional('rejected', rejectionOf(raw.rejected)),
  };
}
