/**
 * Anthropic Messages 端点的失败 → 分级器认得的形状。
 *
 * 与 OpenAI 那条路同一套规矩（见 `openai/errors.ts` 文件头）：结构化身份原样带上
 * （状态码、错误类型、请求标识、重试提示、藏在 `cause` 链里的连接错误码），
 * 构造消息前一律脱敏，端点原始响应体不保留。错误类型（`rate_limit_error`、
 * `billing_error`……）作为 `code` 交给 `retry.ts` 的分级表，本层不判重试。
 */
import { redactSecrets } from '../redact.js';
import { isModelError } from '../types.js';
import { connectionCodeOf, retryAfterMsOf } from '../openai/errors.js';

export interface AnthropicEndpointErrorInit {
  readonly status?: number | undefined;
  readonly code?: string | undefined;
  readonly type?: string | undefined;
  readonly requestId?: string | undefined;
  readonly retryAfterMs?: number | undefined;
}

/** 字段名与 `classifyFailure` 读的那几个对齐，分级表不需要为它开特例。 */
export class AnthropicEndpointError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly type: string | undefined;
  readonly requestId: string | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(message: string, init: AnthropicEndpointErrorInit = {}) {
    super(message);
    this.name = 'AnthropicEndpointError';
    this.status = init.status;
    this.code = init.code;
    this.type = init.type;
    this.requestId = init.requestId;
    this.retryAfterMs = init.retryAfterMs;
  }
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * 非 2xx 响应 → 端点错误。响应体按 `{type:'error', error:{type, message}}` 读，
 * 读不出时以状态行作消息，分级仍按状态码走。
 */
export async function errorOfResponse(
  response: Response,
  apiKey: string,
): Promise<AnthropicEndpointError> {
  const text = await response.text().catch(() => '');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const error = recordOf(recordOf(body).error);
  const type = typeof error.type === 'string' && error.type !== '' ? error.type : undefined;
  const raw =
    typeof error.message === 'string' && error.message !== ''
      ? error.message
      : `${response.status} ${response.statusText}`.trim();
  const requestId = response.headers.get('request-id') ?? undefined;
  return new AnthropicEndpointError(redactSecrets(raw, { secrets: [apiKey] }), {
    status: response.status,
    ...(type === undefined ? {} : { code: type, type }),
    ...(requestId === undefined ? {} : { requestId }),
    retryAfterMs: retryAfterMsOf(response.headers),
  });
}

/** 取 `cause` 链最深处的原文：`fetch failed` 本身不说明发生了什么。 */
function deepestMessage(error: unknown): string | undefined {
  let current: unknown = recordOf(error).cause;
  let deepest: string | undefined;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth += 1) {
    const message = recordOf(current).message;
    if (typeof message === 'string' && message !== '') {
      deepest = message;
    }
    current = recordOf(current).cause;
  }
  return deepest;
}

/** 请求途中抛出的任何东西 → 分级器认得的错误。本包自己的 `ModelError` 与端点错误只补脱敏。 */
export function toAnthropicError(raw: unknown, apiKey: string): unknown {
  if (isModelError(raw)) {
    return raw;
  }
  const safe = (text: string): string => redactSecrets(text, { secrets: [apiKey] });
  if (raw instanceof AnthropicEndpointError) {
    return new AnthropicEndpointError(safe(raw.message), raw);
  }
  if (raw instanceof Error && raw.name === 'AbortError') {
    return new AnthropicEndpointError(safe(raw.message), { code: 'MODEL_ABORTED' });
  }
  const message = raw instanceof Error ? raw.message : String(raw);
  const code = connectionCodeOf(raw);
  const detail = deepestMessage(raw);
  if (code === undefined && detail === undefined) {
    return new AnthropicEndpointError(safe(message));
  }
  const full = detail === undefined ? message : `${message} ${detail}`;
  const resolved = code ?? 'MODEL_NETWORK';
  return new AnthropicEndpointError(safe(`${full}（${resolved}）`), { code: resolved });
}
