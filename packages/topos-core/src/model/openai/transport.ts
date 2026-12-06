import { isMiniMaxModel } from './inline-reasoning.js';
/**
 * 基于 OpenAI 官方 SDK 的传输层（design D1 / D5）。
 *
 * **只用它的请求与流式能力**，不碰它自带的助手、运行器与工具循环——那些抽象会规定
 * agent 怎么想，而循环、工具调度、审批、历史投影是本项目已经实现且有大量测试守着的
 * 核心资产。引入一个 API 客户端不违反零框架约束；引入一个编排框架才违反。
 *
 * **SDK 的内置重试一律关闭**（`maxRetries: 0`）。它的粒度表达不了本项目的规则：
 * 「上下文超限先裁剪再重试一次」「沙箱不可用一律 fail-closed」「重试提示超阈直接终止
 * 而非截断续等」。重试决策仍归 `retry.ts` 的分级表。
 *
 * **端点仍然由部署方指定**：`baseUrl` 与 `apiKey` 字段都必须显式提供；无认证端点的
 * `apiKey` 可为空。实现**刻意不读环境变量**——
 * SDK 默认会去捡 `OPENAI_API_KEY` / `OPENAI_BASE_URL`，那意味着一台配了别的项目的
 * 机器上，本包会拿着一份谁也没打算给它的凭证去打一个谁也没指定的端点。
 */
import type OpenAI from 'openai';

import {
  ModelError,
  type AuxiliaryPromptRequest,
  type EmbeddingTransportRequest,
  type ModelCallResponse,
  type ModelCatalogEntry,
  type ModelStreamChunk,
  type ModelTransport,
  type TransportContext,
  type TransportRequest,
} from '../types.js';
import { createFillNoticeGate, createOnceNoticeGate, type UsageField } from '../usage.js';
import { parseModelListing } from './model-listing.js';

import { responseOf } from './chat-response.js';
import { createChunkTranslator, type ChunkTranslatorOptions } from './chunks.js';
import { toEndpointError } from './errors.js';
import { buildChatRequest, type RequestBuildOptions } from './request.js';
import {
  completePromptResponses,
  completeResponses,
  streamResponses,
  type ResponsesCallDeps,
} from './responses-transport.js';
import { loadOpenAISdk, requestOptionsOf } from './sdk.js';
import type { TransportGates, UsageObservation } from './usage.js';
import { defaultWireApiOf, type OpenAIWireApi } from './wire-api.js';

/**
 * 单次请求的等待上限。
 *
 * 缺省半小时，远高于 SDK 自己的十分钟：实测一次生成就有 908 秒，按十分钟切断会把
 * 一次本来正常的长生成变成一次超时失败。流式下这个上限约束的是整条流的时长。
 */
const DEFAULT_TIMEOUT_MS = 1_800_000;

export interface OpenAITransportOptions extends RequestBuildOptions {
  readonly id?: string;
  /** 端点根地址（形如 `…/v1`）。**必填**，本包不猜端点。 */
  readonly baseUrl: string;
  /** 凭证。Bearer 认证时必填；无认证时可为空。只经内存传递。 */
  readonly apiKey: string;
  /** 显式值优先；省略时保留旧契约：空密钥表示无认证，其余为 Bearer。 */
  readonly auth?: 'bearer' | 'none' | undefined;
  /**
   * 端点**确实不回传**的用量字段，**预先声明它们只为省掉那条提醒**。
   *
   * 缺省空表：不声明照样能跑——缺项一律补零并如实进 `filled`，只是首次会经 `notice`
   * 事件说一声（每个字段只说一次）。声明的意思因此是「我知道这个端点不回传这几项，
   * 别再提醒我」，而不是「允许补零」。
   */
  readonly fillUsage?: readonly UsageField[];
  /** 缓存命中量是否计在 `prompt_tokens` 之内。缺省是（OpenAI 官方口径）。 */
  readonly cachedTokensIncludedInPrompt?: boolean;
  /** 自定义 `fetch`（代理隧道、测试替身）。 */
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly defaultHeaders?: Readonly<Record<string, string>>;
  readonly onUsage?: (observation: UsageObservation) => void;
  /** 每条原始分块的旁路出口，供冒烟录制真实形态。 */
  readonly onRawChunk?: (raw: unknown) => void;
  /**
   * 对话调用的线上形状。缺省按端点地址选（`wire-api.ts`）：官方主机走 Responses，
   * 其余走 chat completions。向量与模型目录不受它影响。
   */
  readonly wireApi?: OpenAIWireApi;
}

/**
 * 地址得是一条**绝对的 http(s) 地址**。
 *
 * 只判非空是不够的：`api.example`、`127.0.0.1:1234`、`/v1` 这些都非空，而 SDK 随后
 * 自己 `new URL()` 抛出来的是一句光秃秃的 `Invalid URL`——不说是哪个字段、哪个档案、
 * 期望长什么样。实测就是这么现形的：用户配了一个模型档案，界面上一条红色的
 * `Invalid URL`，而他无从知道该去改哪儿。
 *
 * 协议也要判：`ftp://` / `file://` 解析得过 `new URL`，但 SDK 根本不会走那些协议。
 * 放过去只是把同一个失败推到第一次真的发请求那一刻，而那时现场更远。
 */
function urlProblemOf(value: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return '解析不出来（要带上协议头，形如 http://127.0.0.1:11434/v1）';
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    ? undefined
    : `协议是 ${parsed.protocol}，而这个接口只走 http 或 https`;
}

function requireConfig(options: OpenAITransportOptions): 'bearer' | 'none' {
  const auth = authOf(options);
  const missing = [
    ...(typeof options.baseUrl !== 'string' || options.baseUrl.trim() === '' ? ['baseUrl'] : []),
    ...(auth !== 'none' && (typeof options.apiKey !== 'string' || options.apiKey.trim() === '')
      ? ['apiKey']
      : []),
  ];
  if (missing.length > 0) {
    throw new ModelError(
      'MODEL_TRANSPORT_UNUSABLE',
      `装配 OpenAI 传输层缺少 ${missing.join(' 与 ')}：本包不认识任何端点，也不会去环境变量里捡一个。` +
        '请由组合根显式传入端点地址与凭证。',
    );
  }
  const problem = urlProblemOf(options.baseUrl.trim());
  if (problem !== undefined) {
    // 点名字段：拒绝理由里没有 `baseUrl` 三个字的话，用户手上只有"某个地址不对"。
    throw new ModelError(
      'MODEL_TRANSPORT_UNUSABLE',
      `装配 OpenAI 传输层的 baseUrl ${problem}。去模型设置里把这个档案的端点地址改对。`,
    );
  }
  return auth;
}

function authOf(options: OpenAITransportOptions): 'bearer' | 'none' {
  if (options.auth !== undefined) {
    return options.auth;
  }
  return typeof options.apiKey === 'string' && options.apiKey.trim() === '' ? 'none' : 'bearer';
}

function translatorOptionsOf(
  options: OpenAITransportOptions,
  gates: TransportGates,
  model: string,
): ChunkTranslatorOptions {
  return {
    inlineReasoning: isMiniMaxModel(model),
    noticeGate: gates.fill,
    cacheScopeGate: gates.cacheScope,
    ...(options.cachedTokensIncludedInPrompt === undefined
      ? {}
      : { cachedTokensIncludedInPrompt: options.cachedTokensIncludedInPrompt }),
    ...(options.onUsage === undefined ? {} : { onUsage: options.onUsage }),
    ...(options.onRawChunk === undefined ? {} : { onRawChunk: options.onRawChunk }),
  };
}

async function listModelsWithClient(
  clientOf: () => Promise<OpenAI>,
  context: TransportContext,
  fail: (error: unknown) => unknown,
): Promise<readonly ModelCatalogEntry[]> {
  try {
    /* 不走 `client.models.list`：它只认 `data` 数组，而有的网关回的是 `models` 映射。 */
    const client = await clientOf();
    return parseModelListing(await client.get('/models', requestOptionsOf(context)));
  } catch (error: unknown) {
    throw fail(error);
  }
}

async function embedWithClient(
  clientOf: () => Promise<OpenAI>,
  request: EmbeddingTransportRequest,
  context: TransportContext,
  fail: (error: unknown) => unknown,
): Promise<readonly (readonly number[])[]> {
  try {
    const client = await clientOf();
    const response = await client.embeddings.create(
      {
        model: request.model,
        input: [...request.input],
        encoding_format: 'float',
        ...(request.dimensions === undefined ? {} : { dimensions: request.dimensions }),
      },
      requestOptionsOf(context),
    );
    return [...response.data]
      .sort((left, right) => left.index - right.index)
      .map((entry) => [...entry.embedding]);
  } catch (error: unknown) {
    throw fail(error);
  }
}

async function completePromptWithClient(
  clientOf: () => Promise<OpenAI>,
  request: AuxiliaryPromptRequest,
  context: TransportContext,
  options: OpenAITransportOptions,
  gates: TransportGates,
  fail: (error: unknown) => unknown,
): Promise<string> {
  let completion;
  try {
    const client = await clientOf();
    completion = await client.chat.completions.create(
      {
        model: request.model,
        messages: [{ role: 'user', content: request.prompt }],
        temperature: request.temperature ?? 0,
        stream: false,
        ...(request.maxOutputTokens === undefined
          ? {}
          : { [options.maxTokensField ?? 'max_tokens']: request.maxOutputTokens }),
      },
      requestOptionsOf(context),
    );
  } catch (error: unknown) {
    throw fail(error);
  }
  const content = responseOf(
    completion as unknown as Record<string, unknown>,
    options,
    gates,
    request.model,
  ).text;
  if (typeof content !== 'string' || content.trim() === '') {
    throw new ModelError('MODEL_RESPONSE_INVALID', '文本补全端点没有返回正文。');
  }
  return content;
}

function requestBuildOptionsOf(options: OpenAITransportOptions): RequestBuildOptions {
  return {
    ...(options.maxTokensField === undefined ? {} : { maxTokensField: options.maxTokensField }),
    ...(options.includeUsage === undefined ? {} : { includeUsage: options.includeUsage }),
  };
}

function clientOptionsOf(
  options: OpenAITransportOptions,
  auth: ReturnType<typeof requireConfig>,
): ConstructorParameters<typeof OpenAI>[0] {
  return {
    baseURL: options.baseUrl,
    // SDK 构造器强制要求非空凭证；无认证渠道用一个不会出端点的
    // 内部占位值，随后由 defaultHeaders 的 null 语义清除 Authorization。
    apiKey: auth === 'none' ? 'unused' : options.apiKey,
    // D5：重试决策归自有分级表，SDK 不许在我们背后偷偷重发。
    maxRetries: 0,
    timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.defaultHeaders === undefined && auth !== 'none'
      ? {}
      : {
          defaultHeaders: {
            ...options.defaultHeaders,
            // OpenAI SDK 先加默认 Bearer 头，后合并 defaultHeaders；`null` 是它的
            // 公开清除语义，可保证无认证渠道不发伪凭证。
            ...(auth === 'none' ? { Authorization: null } : {}),
          },
        }),
  };
}

export function createOpenAITransport(options: OpenAITransportOptions): ModelTransport {
  const auth = requireConfig(options);
  // 闸门挂在**传输层实例**上：「这个端点不回传缓存写入量」是关于端点的一句话，
  // 说一遍就够了。挂在每次调用上，用户会在每一轮看到同一句提醒。
  const gates: TransportGates = {
    fill: createFillNoticeGate(options.fillUsage ?? []),
    cacheScope: createOnceNoticeGate(),
  };
  const construct = async (): Promise<OpenAI> => {
    const { default: Client } = await loadOpenAISdk();
    return new Client(clientOptionsOf(options, auth));
  };
  let client: Promise<OpenAI> | undefined;
  const clientOf = (): Promise<OpenAI> => (client ??= construct());
  const buildOptions = requestBuildOptionsOf(options);
  const fail = (error: unknown): unknown => toEndpointError(error, { apiKey: options.apiKey });
  const wire = options.wireApi ?? defaultWireApiOf(options.baseUrl);
  const responses: ResponsesCallDeps | undefined =
    wire === 'responses' ? { clientOf, options, gates, fail } : undefined;

  return {
    id: options.id ?? 'openai',

    async listModels(context: TransportContext): Promise<readonly ModelCatalogEntry[]> {
      return listModelsWithClient(clientOf, context, fail);
    },

    async embed(
      request: EmbeddingTransportRequest,
      context: TransportContext,
    ): Promise<readonly (readonly number[])[]> {
      return embedWithClient(clientOf, request, context, fail);
    },

    async completePrompt(
      request: AuxiliaryPromptRequest,
      context: TransportContext,
    ): Promise<string> {
      if (responses !== undefined) {
        return completePromptResponses(responses, request, context);
      }
      return completePromptWithClient(clientOf, request, context, options, gates, fail);
    },

    async *stream(
      request: TransportRequest,
      context: TransportContext,
    ): AsyncIterable<ModelStreamChunk> {
      if (responses !== undefined) {
        yield* streamResponses(responses, request, context);
        return;
      }
      const body = buildChatRequest({ ...request, stream: true }, buildOptions);
      const translator = createChunkTranslator(translatorOptionsOf(options, gates, request.model));
      let stream;
      try {
        const client = await clientOf();
        stream = await client.chat.completions.create(
          body as unknown as Parameters<typeof client.chat.completions.create>[0] & {
            stream: true;
          },
          requestOptionsOf(context),
        );
      } catch (error: unknown) {
        throw fail(error);
      }
      try {
        for await (const raw of stream) {
          yield* translator.translate(raw);
        }
      } catch (error: unknown) {
        throw fail(error);
      }
      if (context.signal?.aborted === true) {
        // SDK 在中止时**静默结束**这条流而不是抛错。照它的样子往下走，
        // 一次被用户打断的运行会伪装成一次「端点没给终止原因」的响应。
        throw fail(new Error('运行已被中止，模型响应未完成。'));
      }
      yield* translator.tail();
    },

    async complete(
      request: TransportRequest,
      context: TransportContext,
    ): Promise<ModelCallResponse> {
      if (responses !== undefined) {
        return completeResponses(responses, request, context);
      }
      const body = buildChatRequest({ ...request, stream: false }, buildOptions);
      let completion;
      try {
        const client = await clientOf();
        completion = await client.chat.completions.create(
          body as unknown as Parameters<typeof client.chat.completions.create>[0] & {
            stream?: false;
          },
          requestOptionsOf(context),
        );
      } catch (error: unknown) {
        throw fail(error);
      }
      const raw = completion as unknown as Record<string, unknown>;
      return responseOf(raw, options, gates, request.model);
    },
  };
}
