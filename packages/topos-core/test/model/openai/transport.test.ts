import { describe, expect, it } from 'vitest';

import { createModelClient } from '@/model/client';
import { OpenAIEndpointError, createOpenAITransport } from '@/model/openai/index';
import { classifyFailure } from '@/model/retry';
import { REDACTION_PLACEHOLDER } from '@/model/redact';
import type { ModelStreamChunk, TransportRequest } from '@/model/types';

import { messagesOf } from '../support';
import { chunkOf, fakeFetch, textStream, usageChunkOf, wireUsage, type FakeFetch } from './support';

/**
 * 传输层的整条链路：**真的经过 SDK**（假 `fetch` 只负责回字节）。
 *
 * 这一层要验的正是「SDK 给出的形状我们接得住」，绕开它直接喂已解析的对象，
 * 验的就只是我们自己写的假设。错误分级尤其如此：SDK 的错误类型、状态码、
 * 响应头与 `cause` 链，是分级判据的全部来源。
 */

/** 编的 key。**真凭证不进测试**——一条为了验证脱敏而泄漏凭证的用例比没有更糟。 */
const FAKE_KEY = 'sk-fake0000111122223333444455556666';

function transportOf(fetchImpl: FakeFetch, extra: Record<string, unknown> = {}) {
  return createOpenAITransport({
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: FAKE_KEY,
    fetch: fetchImpl as unknown as typeof fetch,
    ...extra,
  });
}

function requestOf(extra: Partial<TransportRequest> = {}): TransportRequest {
  return {
    model: 'topos-test-model',
    messages: messagesOf([{ type: 'user.message', text: '干活' }]),
    stream: true,
    ...extra,
  };
}

async function drain(chunks: AsyncIterable<ModelStreamChunk> | undefined): Promise<unknown> {
  const collected: ModelStreamChunk[] = [];
  try {
    for await (const chunk of chunks ?? []) {
      collected.push(chunk);
    }
    return collected;
  } catch (error: unknown) {
    return error;
  }
}

describe('流式：一条完整的调用', () => {
  it('SSE 经 SDK 解析后归一成本包的分块，文本、终止原因、四项用量都在', async () => {
    const fetchImpl = fakeFetch([{ chunks: textStream('好的') }]);
    const chunks = (await drain(
      transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }),
    )) as readonly ModelStreamChunk[];

    expect(chunks.map((chunk) => chunk.type)).toEqual([
      'message_start',
      'text_delta',
      'stop',
      'usage',
    ]);
    expect(chunks.at(-1)).toEqual({
      type: 'usage',
      usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
  });

  it('请求真的打在 chat completions 路径上，且带着凭证与流式用量开关', async () => {
    const fetchImpl = fakeFetch([{ chunks: textStream() }]);
    await drain(transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }));

    expect(fetchImpl.urls[0]).toBe('http://127.0.0.1:1/v1/chat/completions');
    expect(fetchImpl.headers[0]?.authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(fetchImpl.bodies[0]?.stream_options).toEqual({ include_usage: true });
  });

  it('无认证渠道不发 Authorization 请求头', async () => {
    const fetchImpl = fakeFetch([{ chunks: textStream() }]);
    const transport = createOpenAITransport({
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: '',
      auth: 'none',
      fetch: fetchImpl as unknown as typeof fetch,
    });

    await drain(transport.stream?.(requestOf(), { attempt: 1 }));

    expect(fetchImpl.headers[0]?.authorization).toBeUndefined();
  });

  it('请求体里没有任何显式缓存字段——这个接口上没有位置可以标记', async () => {
    const fetchImpl = fakeFetch([{ chunks: textStream() }]);
    await drain(transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }));

    expect(JSON.stringify(fetchImpl.bodies[0])).not.toContain('cache');
  });

  it('端点报了哪几项用量、补了哪几项，如实回报给宿主', async () => {
    const observed: { filled: readonly string[]; reported: readonly string[] }[] = [];
    const fetchImpl = fakeFetch([
      {
        chunks: [
          chunkOf({ content: 'ok' }),
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf({ prompt_tokens: 10, completion_tokens: 2 }),
        ],
      },
    ]);

    await drain(
      transportOf(fetchImpl, {
        fillUsage: ['cacheReadTokens', 'cacheWriteTokens'],
        onUsage: (o: { filled: readonly string[]; reported: readonly string[] }) =>
          observed.push(o),
      }).stream?.(requestOf(), { attempt: 1 }),
    );

    expect(observed.at(-1)?.reported).toEqual(['completion_tokens', 'prompt_tokens']);
    expect(observed.at(-1)?.filled).toEqual(['cacheReadTokens', 'cacheWriteTokens']);
  });

  it('工具调用一路走到客户端，入参从分片里拼回结构化对象', async () => {
    const fetchImpl = fakeFetch([
      {
        chunks: [
          chunkOf({
            tool_calls: [
              {
                index: 0,
                id: 'call_1',
                type: 'function',
                function: { name: 'Read', arguments: '' },
              },
            ],
          }),
          chunkOf({ tool_calls: [{ index: 0, function: { arguments: '{"path":"a.md"}' } }] }),
          chunkOf({}, { finishReason: 'tool_calls' }),
          usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
        ],
      },
    ]);

    const outcome = await createModelClient({ transport: transportOf(fetchImpl) }).call({
      model: 'topos-test-model',
      messages: messagesOf([{ type: 'user.message', text: '读一下' }]),
    });

    expect(outcome.result.stopReason).toBe('tool_use');
    expect(outcome.result.toolCalls).toEqual([
      { callId: 'call_1', name: 'Read', input: { path: 'a.md' } },
    ]);
  });

  it('长度截断落到截断状态，客户端据它把运行判为 truncated 而不是成功', async () => {
    const fetchImpl = fakeFetch([
      {
        chunks: [
          chunkOf({ content: '半句话' }),
          chunkOf({}, { finishReason: 'length' }),
          usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
        ],
      },
    ]);

    const outcome = await createModelClient({ transport: transportOf(fetchImpl) }).call({
      model: 'topos-test-model',
      messages: messagesOf([{ type: 'user.message', text: '写长文' }]),
    });

    expect(outcome.result.stopReason).toBe('max_output_tokens');
  });
});

describe('非流式：降级路径同样可用', () => {
  it('辅助文本与向量能力经过同一传输实例、同一端点配置与鉴权', async () => {
    const fetchImpl = fakeFetch([
      { json: { object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.1] }] } },
      {
        json: {
          id: 'chatcmpl-aux',
          choices: [
            { index: 0, message: { role: 'assistant', content: '[]' }, finish_reason: 'stop' },
          ],
          usage: wireUsage({ prompt: 3, completion: 1, cached: 0, cacheWrite: 0 }),
        },
      },
    ]);
    const transport = transportOf(fetchImpl);

    await expect(
      transport.embed?.({ model: 'embedding-model', input: ['甲'] }, { attempt: 1 }),
    ).resolves.toEqual([[0.1]]);
    await expect(
      transport.completePrompt?.(
        { model: 'organizer-model', prompt: '整理', temperature: 0, maxOutputTokens: 1 },
        { attempt: 1 },
      ),
    ).resolves.toBe('[]');
    expect(fetchImpl.bodies[1]).toMatchObject({ max_tokens: 1 });
    expect(fetchImpl.urls).toEqual([
      'http://127.0.0.1:1/v1/embeddings',
      'http://127.0.0.1:1/v1/chat/completions',
    ]);
    expect(fetchImpl.headers.map((headers) => headers.authorization)).toEqual([
      `Bearer ${FAKE_KEY}`,
      `Bearer ${FAKE_KEY}`,
    ]);
  });

  it('整体响应映射成结果，用量与终止原因都在', async () => {
    const fetchImpl = fakeFetch([
      {
        json: {
          id: 'chatcmpl-1',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: '好的', reasoning_content: '想了一下' },
              finish_reason: 'stop',
            },
          ],
          usage: wireUsage({ prompt: 30, completion: 4, cached: 0, cacheWrite: 0 }),
        },
      },
    ]);

    const response = await transportOf(fetchImpl).complete?.(requestOf({ stream: false }), {
      attempt: 1,
    });

    expect(response).toMatchObject({
      messageId: 'chatcmpl-1',
      text: '好的',
      reasoning: '想了一下',
      stopReason: 'end_turn',
    });
    expect(response?.usage).toEqual({
      inputTokens: 30,
      outputTokens: 4,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it('非流式的工具入参不是合法 JSON 时原样留痕，不执行也不打挂整次调用', async () => {
    const fetchImpl = fakeFetch([
      {
        json: {
          id: 'chatcmpl-1',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                tool_calls: [
                  { id: 'c1', type: 'function', function: { name: 'Read', arguments: '{"pa' } },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: wireUsage({ cached: 0, cacheWrite: 0 }),
        },
      },
    ]);

    const response = await transportOf(fetchImpl).complete?.(requestOf({ stream: false }), {
      attempt: 1,
    });

    // 与流式那条路同一处置（test/model/stream.test.ts）：原文留痕、`input` 缺省，
    // 由循环把「入参不是合法 JSON」回灌给模型让它重发，而不是终止整次运行。
    expect(response?.toolCalls).toEqual([{ callId: 'c1', name: 'Read', malformedInput: '{"pa' }]);
    expect('input' in (response?.toolCalls?.[0] ?? {})).toBe(false);
    expect(response?.stopReason).toBe('tool_use');
  });
});

describe('错误分级：判据全部来自 SDK 给出的形状', () => {
  const failureOf = async (
    status: number,
    body: unknown,
    responseHeaders: Record<string, string> = {},
  ): Promise<OpenAIEndpointError> => {
    const fetchImpl = fakeFetch([{ status, body: JSON.stringify(body), responseHeaders }]);
    return (await drain(
      transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }),
    )) as OpenAIEndpointError;
  };

  it('429 判限流、500 判过载、401 判鉴权、404 判模型不存在', async () => {
    const cases: readonly [number, string][] = [
      [429, 'rate-limit'],
      [500, 'overloaded'],
      [401, 'auth'],
      [404, 'not-found'],
    ];

    for (const [status, category] of cases) {
      const error = await failureOf(status, { error: { message: '拒绝', type: 'x' } });

      expect(error).toBeInstanceOf(OpenAIEndpointError);
      expect(classifyFailure(error).category).toBe(category);
    }
  });

  it('400 + 超限措辞判为上下文超限；同样是 400 的参数错误判为不可重试', async () => {
    const overflow = await failureOf(400, {
      error: {
        message:
          "This model's maximum context length is 1048576 tokens. However, you requested 1500116 tokens.",
        type: 'invalid_request_error',
        code: 'invalid_request_error',
      },
    });
    const other = await failureOf(400, {
      error: {
        message: 'invalid max_tokens',
        type: 'invalid_request_error',
        code: 'invalid_request_error',
      },
    });

    // 结构化字段完全一样，只有文案不同——这就是措辞表存在的全部理由。
    expect(overflow.code).toBe(other.code);
    expect(overflow.status).toBe(other.status);
    expect(classifyFailure(overflow).category).toBe('context-overflow');
    expect(classifyFailure(overflow).error.retryable).toBe(true);
    expect(classifyFailure(other).category).toBe('fatal');
  });

  it('端点给了专用码时优先用码，且**码被原样保留**——那条路比正则可靠得多', async () => {
    const error = await failureOf(400, {
      error: {
        message: '随便一句话',
        type: 'invalid_request_error',
        code: 'context_length_exceeded',
      },
    });
    const classified = classifyFailure(error);

    expect(classified.category).toBe('context-overflow');
    expect(classified.error.code).toBe('context_length_exceeded');
  });

  it('流中途的 error 事件没有状态码，只靠码分流——认不出就会被当成不可重试', async () => {
    const fetchImpl = fakeFetch([
      {
        chunks: [
          chunkOf({ content: '开始' }),
          {
            error: {
              message: 'Rate limit reached',
              type: 'rate_limit_error',
              code: 'rate_limit_exceeded',
            },
          },
        ],
      },
    ]);
    const error = (await drain(
      transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }),
    )) as OpenAIEndpointError;

    expect(error.status).toBeUndefined();
    expect(error.code).toBe('rate_limit_exceeded');
    expect(classifyFailure(error).category).toBe('rate-limit');
  });

  it('重试提示从响应头归一成毫秒，秒与毫秒两种写法都认', async () => {
    const seconds = await failureOf(429, { error: { message: '慢点' } }, { 'retry-after': '30' });
    const millis = await failureOf(
      429,
      { error: { message: '慢点' } },
      { 'retry-after-ms': '1500' },
    );

    expect(seconds.retryAfterMs).toBe(30_000);
    expect(millis.retryAfterMs).toBe(1_500);
  });

  it('SDK 自己不许重试：一次 500 只发出一次请求', async () => {
    const fetchImpl = fakeFetch([
      { status: 500, body: JSON.stringify({ error: { message: '炸了' } }) },
    ]);

    await drain(transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }));

    // 重试决策归自有分级表：SDK 在我们背后偷偷重发，退避曲线与次数上限就全是假的。
    expect(fetchImpl.urls).toHaveLength(1);
  });

  it('连接层的真实错误码从 cause 链里挖出来，不因为外层包装而丢失', async () => {
    const socket = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    const fetchImpl = fakeFetch([
      { throws: Object.assign(new TypeError('fetch failed'), { cause: socket }) },
    ]);

    const error = (await drain(
      transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }),
    )) as OpenAIEndpointError;
    const classified = classifyFailure(error);

    // 挖不出来就只剩一句 `Connection error.`，分级看不见码只能判 fatal，
    // 于是一次重试一下就好的网络抖动被当成不可重试的失败直接终止。
    expect(error.code).toBe('ECONNRESET');
    expect(classified.category).toBe('network');
    expect(classified.error.code).toBe('ECONNRESET');
    expect(classified.error.retryable).toBe(true);
  });

  it('挖不出错误码的连接失败仍归网络类——它按定义就是连接失败', async () => {
    const fetchImpl = fakeFetch([{ throws: new TypeError('fetch failed') }]);

    const error = (await drain(
      transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }),
    )) as OpenAIEndpointError;

    expect(classifyFailure(error).category).toBe('network');
  });

  it('流被中止时不假装收到了一个完整响应', async () => {
    const controller = new AbortController();
    const fetchImpl = fakeFetch([{ chunks: [chunkOf({ content: '半' })] }]);
    controller.abort();

    const error = (await drain(
      transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1, signal: controller.signal }),
    )) as OpenAIEndpointError;

    // SDK 在中止时静默结束这条流。照它的样子往下走，一次被打断的运行会伪装成
    // 一次「端点没给终止原因」的响应——那是两件完全不同的事。
    expect(error).toBeInstanceOf(OpenAIEndpointError);
    expect(error.code).toBe('MODEL_ABORTED');
    expect(classifyFailure(error).error.retryable).toBe(false);
  });
});

describe('端点回显凭证时，传输层必须先脱敏（两条构造错误路径都要）', () => {
  /** 实测形态：401 响应把提交上去的 key 掩码后回显在文案里。 */
  const ECHO_BODY = JSON.stringify({
    error: {
      message: `Authentication Fails, Your api key: ****${FAKE_KEY.slice(-4)} is invalid`,
      type: 'authentication_error',
      code: 'invalid_request_error',
    },
  });

  async function httpFailure(): Promise<OpenAIEndpointError> {
    const fetchImpl = fakeFetch([{ status: 401, body: ECHO_BODY }]);
    return (await drain(
      transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }),
    )) as OpenAIEndpointError;
  }

  it('响应错误这条路：消息里不含 key 的任何片段，但留下了看得见的痕迹', async () => {
    const error = await httpFailure();

    expect(error.message).not.toContain(FAKE_KEY.slice(-4));
    expect(error.message).not.toContain(FAKE_KEY);
    expect(error.message).toContain(REDACTION_PLACEHOLDER);
    // 剩下的话仍然读得懂——脱敏不是把诊断一起删掉。
    expect(error.message).toContain('Authentication Fails');
  });

  it('连接失败这条路同样脱敏——代理认证失败的消息会带上凭证', async () => {
    const fetchImpl = fakeFetch([
      { throws: new TypeError(`tunnel auth failed, Proxy-Authorization: Bearer ${FAKE_KEY}`) },
    ]);

    const error = (await drain(
      transportOf(fetchImpl).stream?.(requestOf(), { attempt: 1 }),
    )) as OpenAIEndpointError;

    expect(error.message).not.toContain(FAKE_KEY);
    expect(error.message).toContain(REDACTION_PLACEHOLDER);
  });

  it('结构化字段一个不动：状态码、端点的码与类型都在，分级仍判鉴权失败且不重试', async () => {
    const error = await httpFailure();
    const classified = classifyFailure(error);

    expect(error.status).toBe(401);
    expect(error.code).toBe('invalid_request_error');
    expect(error.type).toBe('authentication_error');
    expect(classified.category).toBe('auth');
    expect(classified.error.code).toBe('MODEL_UNAUTHORIZED');
    expect(classified.error.retryable).toBe(false);
    expect(classified.error.status).toBe(401);
  });

  it('端点原始响应体不被留在错误对象上——留一份就等于只擦了看得见的那一半', async () => {
    const error = await httpFailure();
    const serialized = JSON.stringify({
      own: { ...error },
      message: error.message,
      cause: (error as { cause?: unknown }).cause ?? null,
    });

    // 脱敏只擦得到消息文本；SDK 的错误对象上还挂着**未脱敏的原始响应体**，
    // 把它一并带上，等于一边擦一边在旁边留一份底稿。
    expect(serialized).not.toContain(FAKE_KEY.slice(-4));
    expect('error' in error).toBe(false);
    expect((error as { cause?: unknown }).cause).toBeUndefined();
    // 排障要用的五项一项没丢。
    expect([error.status, error.code, error.type, error.param, error.requestId]).toEqual([
      401,
      'invalid_request_error',
      'authentication_error',
      undefined,
      undefined,
    ]);
  });
});
