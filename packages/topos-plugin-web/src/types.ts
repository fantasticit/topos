/**
 * 网页访问插件的词汇表：名字、错误码与服务商接口。
 *
 * 住在叶子模块里，理由与 `@topos/plugin-image-generation` 的 `types.ts` 相同：事件、工具、
 * 运行时三处都引它，放在任何一处再被别处引回去都会成环。
 */

/** 运行时命名空间：配置口袋的键、用户配置 `config.json` 里 `extensions` 的键。 */
export const WEB_NAMESPACE = 'topos.web';

/** 本包的 npm 名，也是插件 id。事件类型的命名空间由它推出（`pluginEventType`）。 */
export const WEB_PLUGIN_ID = '@topos/plugin-web';

export const WEB_FETCH_TOOL_NAME = 'web_fetch';
export const WEB_SEARCH_TOOL_NAME = 'web_search';

/**
 * 报告 §3.3 的八个码（`WEB_FETCH_TIMEOUT` 与 `WEB_ABORTED` 各算一个）。
 *
 * core 的 `ToolErrorCode` 是闭集，这八个码不进那张表：工具结果的 `code` 落在 core 的码上
 * （`toolCodeOf`），本表的码写在输出正文的开头，供模型与读日志的人分辨具体原因。
 */
export const WEB_ERROR_CODES = [
  'WEB_INVALID_URL',
  'WEB_BLOCKED_URL',
  'WEB_REDIRECT_BLOCKED',
  'WEB_UNSUPPORTED_CONTENT_TYPE',
  'WEB_FETCH_TOO_LARGE',
  'WEB_FETCH_TIMEOUT',
  'WEB_ABORTED',
  'WEB_PROVIDER_ERROR',
  'WEB_PROVIDER_CREDENTIAL_MISSING',
] as const;

export type WebErrorCode = (typeof WEB_ERROR_CODES)[number];

/**
 * 网页搜索失败的**插件私有**细分（`openspec/changes/topos-web-config-ui` design §3.1）：`WEB_PROVIDER_ERROR`
 * 一个码混装了凭据被拒、错误状态、回包无法识别、网络失败几种情况，结果卡要按它们各说一句。
 * 只给结果卡用，`WEB_*` 码与写给模型的正文不变。
 */
export const SEARCH_FAILURE_REASONS = [
  'credential-missing',
  'credential-rejected',
  'service-error',
  'unrecognized-response',
  'endpoint-blocked',
  'fake-ip',
  'timeout',
  'network',
  'cancelled',
] as const;
export type SearchFailureReason = (typeof SEARCH_FAILURE_REASONS)[number];

/** 本包内部的失败形态。工具层把它翻成一次 `toolFailure`，不抛到运行时外面。 */
export class WebError extends Error {
  readonly code: WebErrorCode;
  /** 搜索失败的细分；抛出处知道就给，不给时按码推（`failureReasonOf`）。 */
  readonly reason: SearchFailureReason | undefined;

  constructor(code: WebErrorCode, message: string, reason?: SearchFailureReason) {
    super(message);
    this.name = 'WebError';
    this.code = code;
    this.reason = reason;
  }
}

/** 一次搜索失败归哪一类。码能说清的按码，其余（解析域名失败、连接被拒等）归网络失败。 */
export function failureReasonOf(error: WebError): SearchFailureReason {
  if (error.reason !== undefined) {
    return error.reason;
  }
  switch (error.code) {
    case 'WEB_BLOCKED_URL':
      return 'endpoint-blocked';
    case 'WEB_ABORTED':
      return 'cancelled';
    case 'WEB_PROVIDER_CREDENTIAL_MISSING':
      return 'credential-missing';
    default:
      return 'network';
  }
}

export interface WebSource {
  readonly url: string;
  readonly title?: string | undefined;
  readonly snippet?: string | undefined;
  readonly publishedAt?: string | undefined;
}

export interface WebSearchResult {
  /** 服务商给的摘要回答；没有就不给。 */
  readonly content?: string | undefined;
  readonly sources: readonly WebSource[];
  readonly truncated: boolean;
}

/**
 * 搜索服务商。工具层只认这个接口，不认识任何具体服务商（design §3.2）。
 *
 * 失败抛 `WebError`；`signal` 中止时抛什么都行，工具层按信号本身判断是超时还是取消。
 */
export interface WebSearchProvider {
  readonly id: string;
  search(
    input: { readonly query: string; readonly maxResults: number },
    signal: AbortSignal,
  ): Promise<WebSearchResult>;
}
