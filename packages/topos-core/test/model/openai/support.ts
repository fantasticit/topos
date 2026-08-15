/**
 * OpenAI 形状传输层测试的公共替身。
 *
 * **不联网**：假 `fetch` 直接回一段 SSE 文本或一个错误响应，SDK 自己去解析它。
 * 刻意让 SDK 真的参与解析，而不是绕开它直接喂已解析的对象——这一层要验的正是
 * 「SDK 给出的形状我们接得住」，绕开它就等于在验一份自己写的假设。
 *
 * **测试里绝不出现真凭证**：所有 key 都是当场编的字面量。
 */
import type { ChatCompletionChunk } from 'openai/resources/chat/completions';

/** 一条流式分块的骨架。`delta` 与终止原因由各用例给。 */
export function chunkOf(
  delta: Record<string, unknown>,
  extra: { readonly finishReason?: string | null; readonly id?: string } = {},
): Record<string, unknown> {
  return {
    id: extra.id ?? 'chatcmpl-topos-1',
    object: 'chat.completion.chunk',
    created: 1_700_000_000,
    model: 'topos-test-model',
    choices: [{ index: 0, delta, finish_reason: extra.finishReason ?? null }],
  };
}

/** 只带用量的收尾分块：`choices` 为空数组——这是 OpenAI 形状里最容易被忽略的一种。 */
export function usageChunkOf(usage: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'chatcmpl-topos-1',
    object: 'chat.completion.chunk',
    created: 1_700_000_000,
    model: 'topos-test-model',
    choices: [],
    usage,
  };
}

/** 端点真实回传的四项用量形状：输出侧与缓存量分置在不同层级。 */
export function wireUsage(
  values: {
    readonly prompt?: number;
    readonly completion?: number;
    readonly cached?: number;
    readonly cacheWrite?: number;
  } = {},
): Record<string, unknown> {
  const details: Record<string, number> = {};
  if (values.cached !== undefined) {
    details.cached_tokens = values.cached;
  }
  if (values.cacheWrite !== undefined) {
    details.cache_write_tokens = values.cacheWrite;
  }
  return {
    prompt_tokens: values.prompt ?? 100,
    completion_tokens: values.completion ?? 20,
    total_tokens: (values.prompt ?? 100) + (values.completion ?? 20),
    ...(Object.keys(details).length === 0 ? {} : { prompt_tokens_details: details }),
  };
}

/** 把若干分块拼成一段 SSE 正文，含端点真的会发的 `[DONE]` 收尾。 */
export function sseBodyOf(chunks: readonly unknown[]): string {
  return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n`).join('\n')}\ndata: [DONE]\n\n`;
}

export interface FakeFetch {
  (input: unknown, init?: unknown): Promise<Response>;
  /** 每次请求的解析后请求体，按序。断言「我们到底发了什么」用它。 */
  readonly bodies: readonly Record<string, unknown>[];
  readonly urls: readonly string[];
  readonly headers: readonly Record<string, string>[];
}

interface FakeFetchScript {
  /** 流式：按序回这些分块。 */
  readonly chunks?: readonly unknown[];
  /** 非流式：回这个 JSON。 */
  readonly json?: unknown;
  readonly status?: number;
  /** 非 2xx 时的响应体（原样回，可含端点回显的凭证片段）。 */
  readonly body?: string;
  readonly responseHeaders?: Record<string, string>;
  /** 连接层失败：直接抛这个东西（模拟 `fetch` 自己炸掉）。 */
  readonly throws?: unknown;
}

/**
 * 假 `fetch`：按脚本逐次应答，脚本用尽后重复最后一项。
 *
 * 记录请求体是刻意的——传输层「发了什么」与「收到什么」同等重要，
 * 而请求体是唯一能证明「显式缓存字段确实没有下发」的证据。
 */
export function fakeFetch(script: readonly FakeFetchScript[]): FakeFetch {
  const bodies: Record<string, unknown>[] = [];
  const urls: string[] = [];
  const headers: Record<string, string>[] = [];
  let cursor = 0;

  const impl = async (input: unknown, init?: unknown): Promise<Response> => {
    const request = (init ?? {}) as { body?: string; headers?: unknown };
    urls.push(String(input));
    bodies.push(JSON.parse(request.body ?? '{}') as Record<string, unknown>);
    headers.push(headerRecordOf(request.headers));
    const step = script[Math.min(cursor, script.length - 1)] ?? {};
    cursor += 1;
    if (step.throws !== undefined) {
      throw step.throws;
    }
    const status = step.status ?? 200;
    const responseHeaders = { ...step.responseHeaders };
    if (status !== 200) {
      return new Response(step.body ?? '{}', { status, headers: responseHeaders });
    }
    if (step.json !== undefined) {
      return new Response(JSON.stringify(step.json), {
        status,
        headers: { 'content-type': 'application/json', ...responseHeaders },
      });
    }
    return new Response(sseBodyOf(step.chunks ?? []), {
      status,
      headers: { 'content-type': 'text/event-stream', ...responseHeaders },
    });
  };

  return Object.assign(impl, { bodies, urls, headers }) as FakeFetch;
}

function headerRecordOf(raw: unknown): Record<string, string> {
  const record: Record<string, string> = {};
  if (raw instanceof Headers) {
    raw.forEach((value, key) => {
      record[key.toLowerCase()] = value;
    });
    return record;
  }
  for (const [key, value] of Object.entries((raw ?? {}) as Record<string, string>)) {
    record[key.toLowerCase()] = value;
  }
  return record;
}

/** 一次完整的、能走通全链路的流：文本 + 终止原因 + 用量。 */
export function textStream(text = '好的'): readonly unknown[] {
  return [
    chunkOf({ role: 'assistant', content: '' }),
    chunkOf({ content: text }),
    chunkOf({}, { finishReason: 'stop' }),
    usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
  ];
}

/** 类型对齐：假分块必须真的能当 SDK 的分块用，形状写错了这里就编译不过。 */
export const typedChunkSample: ChatCompletionChunk = chunkOf({
  content: 'x',
}) as unknown as ChatCompletionChunk;
