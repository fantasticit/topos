/**
 * SDK 的错误 → 分级器认得的形状（design D3 第四条差异、D5）。
 *
 * **分级仍由本包的策略表决定**，SDK 只是分类的输入之一：它的重试粒度表达不了
 * 「上下文超限先裁剪再重试一次」「沙箱不可用一律 fail-closed」「重试提示超阈直接终止」
 * 这三条规则，所以 SDK 自带重试是关掉的（见 `transport.ts`）。
 *
 * 本文件只做两件事，两件都不许省：
 *
 *  1. **把结构化身份挖出来并原样带上**：状态码、端点自己的错误码、类型、参数名、
 *     请求标识，以及**藏在 `cause` 链里的连接错误码**。SDK 把连接失败统一包成
 *     `APIConnectionError`（消息是一句 `Connection error.`），真正的 `ECONNRESET`
 *     在里面第二层——不挖出来，分级看不见码就只能判「认不出来的失败」，
 *     于是一次典型的、重试一下就好的网络抖动被当成不可重试的失败直接终止。
 *  2. **构造消息前一律脱敏**。实测有端点在 401 里把提交上去的 key 掩码后回显在文案里，
 *     而错误消息会一路走到事件流、日志与现场导出。
 *
 * **端点原始响应体刻意不保留**。它正是那个回显凭证的东西；留一份在 `cause` 上，
 * 脱敏就等于只擦了看得见的那一半。排障要用的是状态码、码、类型、参数名与请求标识，
 * 这五项都在，一项没丢。
 */
import type { APIError } from 'openai';

import { redactSecrets } from '../redact.js';
import { isModelError } from '../types.js';

import { loadedOpenAISdk } from './sdk.js';

/** 沿 `cause` 链往下找的最大深度。再深就不是"包了一层"而是别的问题了。 */
const MAX_CAUSE_DEPTH = 5;

/** 连接错误码的形状：全大写、无空格（`ECONNRESET`、`UND_ERR_SOCKET`）。 */
const ERRNO_PATTERN = /^[A-Z][A-Z0-9_]{2,}$/;

/**
 * 端点侧失败的统一形状。
 *
 * 字段名刻意与 `classifyFailure` 读的那几个对齐（`code` / `status` / `retryAfterMs`），
 * 因此不需要在分级器里为 SDK 开一条特例分支——**分级表只有一份**。
 */
export class OpenAIEndpointError extends Error {
  readonly status: number | undefined;
  /** 端点自己的错误码，**原样保留**；连接失败时是挖出来的 errno。 */
  readonly code: string | undefined;
  readonly type: string | undefined;
  readonly param: string | undefined;
  readonly requestId: string | undefined;
  /** 端点的重试提示（毫秒），由响应头归一而来。 */
  readonly retryAfterMs: number | undefined;

  constructor(message: string, init: OpenAIEndpointErrorInit = {}) {
    super(message);
    this.name = 'OpenAIEndpointError';
    this.status = init.status;
    this.code = init.code;
    this.type = init.type;
    this.param = init.param;
    this.requestId = init.requestId;
    this.retryAfterMs = init.retryAfterMs;
  }
}

export interface OpenAIEndpointErrorInit {
  readonly status?: number | undefined;
  readonly code?: string | undefined;
  readonly type?: string | undefined;
  readonly param?: string | undefined;
  readonly requestId?: string | undefined;
  readonly retryAfterMs?: number | undefined;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * 沿 `cause` 链取回被 SDK 丢掉的原文。
 *
 * 取**最深的那一条**：`fetch failed` 一类的外层消息没有任何信息量，
 * 真正说明白发生了什么的是最里面那句（`read ECONNRESET`、代理的拒绝理由）。
 */
function causeMessageOf(error: unknown): string | undefined {
  let current: unknown = (error as { cause?: unknown }).cause;
  let deepest: string | undefined;
  for (
    let depth = 0;
    depth < MAX_CAUSE_DEPTH && current !== undefined && current !== null;
    depth += 1
  ) {
    const message = (current as { message?: unknown }).message;
    if (typeof message === 'string' && message !== '') {
      deepest = message;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return deepest;
}

/** 沿 `cause` 链挖真实的连接错误码。SDK 的包装让它比从前深了一层。 */
export function connectionCodeOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < MAX_CAUSE_DEPTH && current !== undefined && current !== null;
    depth += 1
  ) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && ERRNO_PATTERN.test(code)) {
      return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * 响应头里的重试提示 → 毫秒。
 *
 * 两种写法都认：`retry-after-ms`（毫秒）与 `retry-after`（秒，或一个 HTTP 日期）。
 * 认不出就返回 `undefined`——**宁可退回自己的退避曲线，也不要按一个解析错的数字等待**。
 */
export function retryAfterMsOf(headers: Headers | undefined): number | undefined {
  if (headers === undefined) {
    return undefined;
  }
  const ms = Number(headers.get('retry-after-ms'));
  if (Number.isFinite(ms) && ms >= 0 && headers.get('retry-after-ms') !== null) {
    return ms;
  }
  const raw = headers.get('retry-after');
  if (raw === null) {
    return undefined;
  }
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const at = Date.parse(raw);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

export interface EndpointErrorOptions {
  /** 本次请求用的凭证。只用于脱敏，绝不进消息。 */
  readonly apiKey: string;
}

/**
 * 任何从 SDK 里抛出来的东西 → 分级器认得的错误。
 *
 * 本包自己的 `ModelError`（例如用量校验失败）原样放行：它已经有码了，
 * 再包一层只会把身份埋掉。
 */
export function toEndpointError(raw: unknown, options: EndpointErrorOptions): unknown {
  if (isModelError(raw)) {
    return raw;
  }
  const safe = (text: string): string => redactSecrets(text, { secrets: [options.apiKey] });
  if (raw instanceof OpenAIEndpointError) {
    // 本层自己从事件里转出来的失败（`response.failed`）：结构化字段已齐，只补一道脱敏。
    // 走下面的兜底分支会把小写的端点错误码当成不是 errno 而丢掉。
    return new OpenAIEndpointError(safe(raw.message), {
      status: raw.status,
      code: raw.code,
      type: raw.type,
      param: raw.param,
      requestId: raw.requestId,
      retryAfterMs: raw.retryAfterMs,
    });
  }
  const sdk = loadedOpenAISdk();
  if (sdk !== undefined && raw instanceof sdk.APIUserAbortError) {
    return new OpenAIEndpointError(safe(raw.message), { code: 'MODEL_ABORTED' });
  }
  if (sdk !== undefined && raw instanceof sdk.APIConnectionError) {
    // SDK 把连接失败的原文整个丢掉，只留一句 `Connection error.`——排障时
    // 「读取时连接被重置」与「代理拒绝了这次隧道」看起来一模一样。原文从 `cause`
    // 链里取回来，与挖错误码是同一趟。
    //
    // 取回来的原文**必须脱敏**：它是代理与操作系统写的字符串，代理认证失败一类的
    // 消息就会带上 `Proxy-Authorization`。走同一个出口。
    const code = connectionCodeOf(raw) ?? 'MODEL_NETWORK';
    const detail = causeMessageOf(raw);
    const message = detail === undefined ? raw.message : `${raw.message} ${detail}`;
    return new OpenAIEndpointError(safe(`${message}（${code}）`), { code });
  }
  if (sdk !== undefined && raw instanceof sdk.APIError) {
    return fromApiError(raw, safe);
  }
  const message = raw instanceof Error ? raw.message : String(raw);
  const code = connectionCodeOf(raw);
  return new OpenAIEndpointError(safe(message), { ...(code === undefined ? {} : { code }) });
}

function fromApiError(raw: APIError, safe: (text: string) => string): OpenAIEndpointError {
  return new OpenAIEndpointError(safe(raw.message), {
    status: typeof raw.status === 'number' ? raw.status : undefined,
    // 流中途的 `{"error": ...}` 事件没有状态码，只有码——那时它就是全部判据。
    code: stringOrUndefined(raw.code),
    type: stringOrUndefined(raw.type),
    param: stringOrUndefined(raw.param),
    requestId: stringOrUndefined(raw.requestID),
    retryAfterMs: retryAfterMsOf(raw.headers),
  });
}
