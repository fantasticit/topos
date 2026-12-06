/**
 * Anthropic Messages 线上形状的传输层（`POST {baseUrl}/v1/messages`）。
 *
 * **它不是"某个端点"，是一种线上形状**：除了官方接口，一批国内 Coding Plan 与中转服务
 * 也以同一形状提供服务。与 `createOpenAITransport` 对等：同一个 `ModelTransport` 端口、
 * 同一张重试分级表（本层不重试，错误一律交 `retry.ts`）、同一套用量补零与提醒闸门。
 *
 * **直接走 `fetch`，不引官方 SDK**：要对接的大多是兼容端点，请求头必须由我们钉死——
 * `anthropic-version` 固定为各家都认的 `2023-06-01`，凭证缺省走 `x-api-key`，部署方声明
 * `credentialHeader: 'authorization'` 时改走 `Authorization: Bearer`（与 Claude Code 的
 * `ANTHROPIC_AUTH_TOKEN` 同一种放法，不少中转只认这一种）。SDK 会按自己的版本
 * 抬高版本头，并从环境变量里捡凭证，两者对兼容端点都是隐患。
 *
 * **端点由部署方指定**：`baseUrl` 取根地址（形如 `https://api.anthropic.com`，与客户端常见的
 * 环境变量写法一致），本层补 `/v1/messages`；已经以 `/v1` 结尾的地址不重复补。
 */
import {
  ModelError,
  type AuxiliaryPromptRequest,
  type ModelCallResponse,
  type ModelCatalogEntry,
  type ModelStreamChunk,
  type ModelTransport,
  type TransportContext,
  type TransportRequest,
} from '../types.js';
import { createFillNoticeGate, createOnceNoticeGate, type UsageField } from '../usage.js';
import { parseModelListing } from '../openai/model-listing.js';
import type { TransportGates, UsageObservation } from '../openai/usage.js';

import { AnthropicEndpointError, errorOfResponse, toAnthropicError } from './errors.js';
import { createAnthropicTranslator, messagesResultOf } from './events.js';
import { buildMessagesRequest } from './request.js';
import { readServerSentEvents } from './sse.js';

/** 各家兼容端点都认的版本头取值。 */
export const ANTHROPIC_VERSION = '2023-06-01';

export const ANTHROPIC_CREDENTIAL_HEADERS = ['x-api-key', 'authorization'] as const;
export type AnthropicCredentialHeader = (typeof ANTHROPIC_CREDENTIAL_HEADERS)[number];

function credentialHeadersOf(options: AnthropicTransportOptions): Record<string, string> {
  return options.credentialHeader === 'authorization'
    ? { authorization: `Bearer ${options.apiKey}` }
    : { 'x-api-key': options.apiKey };
}

/** 单次请求的等待上限，与 OpenAI 那条路同值：实测一次生成就有 908 秒。 */
const DEFAULT_TIMEOUT_MS = 1_800_000;

export interface AnthropicTransportOptions {
  readonly id?: string;
  /** 端点根地址。**必填**，本包不猜端点。 */
  readonly baseUrl: string;
  /** 凭证，按 `credentialHeader` 放进请求头。无认证时可为空。只经内存传递。 */
  readonly apiKey: string;
  readonly auth?: 'bearer' | 'none' | undefined;
  /** 凭证放哪个请求头；缺省 `x-api-key`。 */
  readonly credentialHeader?: AnthropicCredentialHeader | undefined;
  /** 端点确实不回传的用量字段，预先声明只为省掉那条提醒（语义同 OpenAI 那条路）。 */
  readonly fillUsage?: readonly UsageField[];
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly defaultHeaders?: Readonly<Record<string, string>>;
  readonly onUsage?: (observation: UsageObservation) => void;
  readonly onRawChunk?: (raw: unknown) => void;
}

function authOf(options: AnthropicTransportOptions): 'bearer' | 'none' {
  if (options.auth !== undefined) {
    return options.auth;
  }
  return options.apiKey.trim() === '' ? 'none' : 'bearer';
}

function requireConfig(options: AnthropicTransportOptions): 'bearer' | 'none' {
  const auth = authOf(options);
  const missing = [
    ...(options.baseUrl.trim() === '' ? ['baseUrl'] : []),
    ...(auth !== 'none' && options.apiKey.trim() === '' ? ['apiKey'] : []),
  ];
  if (missing.length > 0) {
    throw new ModelError(
      'MODEL_TRANSPORT_UNUSABLE',
      `装配 Anthropic Messages 传输层缺少 ${missing.join(' 与 ')}：本包不认识任何端点，` +
        '也不会去环境变量里捡一个。请由组合根显式传入端点地址与凭证。',
    );
  }
  let parsed: URL | undefined;
  try {
    parsed = new URL(options.baseUrl.trim());
  } catch {
    parsed = undefined;
  }
  if (parsed === undefined || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    throw new ModelError(
      'MODEL_TRANSPORT_UNUSABLE',
      '装配 Anthropic Messages 传输层的 baseUrl 不是 http(s) 地址。去模型设置里把这个档案的端点地址改对。',
    );
  }
  return auth;
}

/** 根地址 → 版本前缀。已经以 `/v1` 结尾的不重复补。 */
export function anthropicApiRoot(baseUrl: string): string {
  const root = baseUrl.trim().replace(/\/+$/, '');
  return root.endsWith('/v1') ? root : `${root}/v1`;
}

function timeoutErrorOf(signal: AbortSignal): unknown {
  return signal.reason instanceof Error && signal.reason.name === 'TimeoutError'
    ? Object.assign(new Error('模型请求超时。'), { code: 'ETIMEDOUT' })
    : undefined;
}

interface Call {
  readonly response: Response;
  readonly signal: AbortSignal;
}

interface Http {
  readonly send: (
    path: string,
    init: { method: 'GET' | 'POST'; body?: unknown },
    context: TransportContext,
  ) => Promise<Call>;
  readonly readJson: (call: Call) => Promise<unknown>;
  readonly fail: (error: unknown) => unknown;
}

/** 请求发送、超时与错误出口。所有调用共用这一处，错误分级只有一个入口。 */
function createHttp(options: AnthropicTransportOptions, auth: 'bearer' | 'none'): Http {
  const root = anthropicApiRoot(options.baseUrl);
  const doFetch = options.fetch ?? fetch;
  const fail = (error: unknown): unknown => toAnthropicError(error, options.apiKey);
  const headers = (): Record<string, string> => ({
    'content-type': 'application/json',
    'anthropic-version': ANTHROPIC_VERSION,
    ...options.defaultHeaders,
    ...(auth === 'none' ? {} : credentialHeadersOf(options)),
  });

  const send: Http['send'] = async (
    path: string,
    init: { method: 'GET' | 'POST'; body?: unknown },
    context: TransportContext,
  ): Promise<Call> => {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const signal =
      context.signal === undefined ? timeout : AbortSignal.any([context.signal, timeout]);
    let response: Response;
    try {
      response = await doFetch(`${root}${path}`, {
        method: init.method,
        headers: headers(),
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal,
      });
    } catch (error: unknown) {
      throw fail(timeoutErrorOf(signal) ?? error);
    }
    if (!response.ok) {
      throw await errorOfResponse(response, options.apiKey);
    }
    return { response, signal };
  };

  const readJson = async (call: Call): Promise<unknown> => {
    try {
      return await call.response.json();
    } catch (error: unknown) {
      throw fail(timeoutErrorOf(call.signal) ?? error);
    }
  };
  return { send, readJson, fail };
}

export function createAnthropicTransport(options: AnthropicTransportOptions): ModelTransport {
  const auth = requireConfig(options);
  const gates: TransportGates = {
    fill: createFillNoticeGate(options.fillUsage ?? []),
    cacheScope: createOnceNoticeGate(),
  };
  const { send, readJson, fail } = createHttp(options, auth);

  const complete = async (
    request: TransportRequest,
    context: TransportContext,
  ): Promise<ModelCallResponse> => {
    const call = await send(
      '/messages',
      { method: 'POST', body: buildMessagesRequest({ ...request, stream: false }) },
      context,
    );
    const body = await readJson(call);
    try {
      return messagesResultOf(body, options, gates, request.model);
    } catch (error: unknown) {
      throw fail(error);
    }
  };

  return {
    id: options.id ?? 'anthropic-messages',

    async listModels(context: TransportContext): Promise<readonly ModelCatalogEntry[]> {
      return parseModelListing(await readJson(await send('/models', { method: 'GET' }, context)));
    },

    async *stream(
      request: TransportRequest,
      context: TransportContext,
    ): AsyncIterable<ModelStreamChunk> {
      const call = await send(
        '/messages',
        { method: 'POST', body: buildMessagesRequest({ ...request, stream: true }) },
        context,
      );
      const translator = createAnthropicTranslator({ model: request.model, gates, ...options });
      try {
        for await (const event of readServerSentEvents(call.response)) {
          yield* translator.translate(event);
        }
      } catch (error: unknown) {
        throw fail(timeoutErrorOf(call.signal) ?? error);
      }
      if (context.signal?.aborted === true) {
        // 中止时流可能静默结束：照它的样子往下走，一次被打断的运行会伪装成「端点没给终止原因」。
        throw new AnthropicEndpointError('运行已被中止，模型响应未完成。', {
          code: 'MODEL_ABORTED',
        });
      }
    },

    complete,

    async completePrompt(
      request: AuxiliaryPromptRequest,
      context: TransportContext,
    ): Promise<string> {
      const call = await send(
        '/messages',
        {
          method: 'POST',
          body: {
            model: request.model,
            max_tokens: request.maxOutputTokens ?? 4096,
            messages: [{ role: 'user', content: request.prompt }],
            ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
          },
        },
        context,
      );
      let text: string | undefined;
      try {
        text = messagesResultOf(await readJson(call), options, gates, request.model).text;
      } catch (error: unknown) {
        throw fail(error);
      }
      if (text === undefined || text.trim() === '') {
        throw new ModelError('MODEL_RESPONSE_INVALID', '文本补全端点没有返回正文。');
      }
      return text;
    },
  };
}
