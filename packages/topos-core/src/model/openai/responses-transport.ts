/**
 * Responses 形状的三种调用：流式、非流式、单轮补全。
 *
 * 凭证、客户端、提醒闸门与错误出口都由 `transport.ts` 持有并传进来——两种线上形状共用
 * 同一个传输层实例，**错误分级只有一个出口**（`fail` → `toEndpointError` → `retry.ts`），
 * 这里不新增任何重试逻辑。
 */
import {
  ModelError,
  type AuxiliaryPromptRequest,
  type ModelCallResponse,
  type ModelStreamChunk,
  type TransportContext,
  type TransportRequest,
} from '../types.js';

import { buildResponsesRequest } from './responses-request.js';
import { createResponsesTranslator, responsesResultOf } from './responses-events.js';
import { requestOptionsOf } from './sdk.js';
import type { TransportGates, UsageReportOptions } from './usage.js';

/**
 * SDK 客户端里本文件用到的那一角，只按结构写、不引 SDK：引 SDK 的文件由
 * `boundary.test.ts` 逐个点名，端点形状只该在那两处被直接消费。
 */
export interface ResponsesClient {
  readonly responses: {
    create(body: never, options?: { signal?: AbortSignal }): PromiseLike<unknown>;
  };
}

export interface ResponsesCallDeps {
  readonly clientOf: () => Promise<ResponsesClient>;
  readonly options: UsageReportOptions & {
    readonly onRawChunk?: ((raw: unknown) => void) | undefined;
  };
  readonly gates: TransportGates;
  readonly fail: (error: unknown) => unknown;
}

export async function* streamResponses(
  deps: ResponsesCallDeps,
  request: TransportRequest,
  context: TransportContext,
): AsyncIterable<ModelStreamChunk> {
  const body = buildResponsesRequest({ ...request, stream: true });
  const translator = createResponsesTranslator({
    model: request.model,
    gates: deps.gates,
    ...deps.options,
  });
  let stream: AsyncIterable<unknown>;
  try {
    const client = await deps.clientOf();
    stream = (await client.responses.create(
      body as never,
      requestOptionsOf(context),
    )) as AsyncIterable<unknown>;
  } catch (error: unknown) {
    throw deps.fail(error);
  }
  try {
    for await (const raw of stream) {
      yield* translator.translate(raw);
    }
  } catch (error: unknown) {
    throw deps.fail(error);
  }
  if (context.signal?.aborted === true) {
    // 与 chat completions 那条路同一处置：SDK 在中止时静默结束这条流，照它的样子往下走，
    // 一次被用户打断的运行会伪装成一次「端点没给终止原因」的响应。
    throw deps.fail(new Error('运行已被中止，模型响应未完成。'));
  }
}

async function createResponse(
  deps: ResponsesCallDeps,
  body: Record<string, unknown>,
  context: TransportContext,
): Promise<unknown> {
  try {
    const client = await deps.clientOf();
    return await client.responses.create(body as never, requestOptionsOf(context));
  } catch (error: unknown) {
    throw deps.fail(error);
  }
}

function resultOf(deps: ResponsesCallDeps, response: unknown, model: string): ModelCallResponse {
  try {
    return responsesResultOf(response, deps.options, deps.gates, model);
  } catch (error: unknown) {
    throw deps.fail(error);
  }
}

export async function completeResponses(
  deps: ResponsesCallDeps,
  request: TransportRequest,
  context: TransportContext,
): Promise<ModelCallResponse> {
  const body = buildResponsesRequest({ ...request, stream: false });
  return resultOf(deps, await createResponse(deps, body, context), request.model);
}

/** 单轮补全：温度只在给出时透传——推理模型可能拒收它，缺省不替调用方做决定。 */
export async function completePromptResponses(
  deps: ResponsesCallDeps,
  request: AuxiliaryPromptRequest,
  context: TransportContext,
): Promise<string> {
  const body = {
    model: request.model,
    input: request.prompt,
    stream: false,
    store: false,
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    // Responses 接口拒收低于 16 的输出上限，最小生成只能压到这里。
    ...(request.maxOutputTokens === undefined
      ? {}
      : { max_output_tokens: Math.max(16, request.maxOutputTokens) }),
  };
  const text = resultOf(deps, await createResponse(deps, body, context), request.model).text;
  if (typeof text !== 'string' || text.trim() === '') {
    throw new ModelError('MODEL_RESPONSE_INVALID', '文本补全端点没有返回正文。');
  }
  return text;
}
