/**
 * Anthropic Messages 传输层：经客户端走通全链路。
 *
 * 假 `fetch` 记录请求地址、请求头与请求体，不出网。判据都落在「真的发了什么、客户端最终
 * 拿到什么」上：路径与版本头错了端点整体拒绝；用量口径错了账单差一个数量级；
 * 错误类型丢了重试策略整体失灵。
 */
import { describe, expect, it } from 'vitest';

import { createModelClient } from '@/model/client';
import { AnthropicEndpointError, createAnthropicTransport } from '@/model/anthropic/index';
import { isModelError, type ModelError } from '@/model/types';

import { messagesOf, recordingSleep } from '../support';
import { fakeFetch, type FakeFetch } from '../openai/support';

const FAKE_KEY = 'sk-ant-fake0000111122223333444455556666';

function transportOf(fetchImpl: FakeFetch, extra: Record<string, unknown> = {}) {
  return createAnthropicTransport({
    baseUrl: 'https://anthropic.test.local',
    apiKey: FAKE_KEY,
    fetch: fetchImpl as unknown as typeof fetch,
    ...extra,
  });
}

function call(fetchImpl: FakeFetch, extra: Record<string, unknown> = {}) {
  const { sleep } = recordingSleep();
  return createModelClient({ transport: transportOf(fetchImpl, extra), retry: { sleep } }).call({
    model: 'claude-x',
    messages: messagesOf([{ type: 'user.message', text: '读一下' }]),
  });
}

const STREAM = [
  {
    type: 'message_start',
    message: {
      id: 'msg_1',
      usage: {
        input_tokens: 12,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 7,
        output_tokens: 1,
      },
    },
  },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先看' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-1' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'ping' },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '我读' } },
  { type: 'content_block_stop', index: 1 },
  {
    type: 'content_block_start',
    index: 2,
    content_block: { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} },
  },
  {
    type: 'content_block_delta',
    index: 2,
    delta: { type: 'input_json_delta', partial_json: '{"path":' },
  },
  {
    type: 'content_block_delta',
    index: 2,
    delta: { type: 'input_json_delta', partial_json: '"a.md"}' },
  },
  { type: 'content_block_stop', index: 2 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 30 } },
  { type: 'message_stop' },
];

describe('Anthropic Messages 传输层：成功路径', () => {
  it('流式：正文、思考、工具调用与用量归一；思考块连同签名与块序进续传状态', async () => {
    const fetchImpl = fakeFetch([{ chunks: STREAM }]);

    const { result } = await call(fetchImpl);

    expect(result.text).toBe('我读');
    expect(result.reasoning).toBe('先看');
    expect(result.stopReason).toBe('tool_use');
    expect(result.toolCalls).toEqual([
      { callId: 'toolu_1', name: 'Read', input: { path: 'a.md' } },
    ]);
    // input_tokens 不含缓存：不做减法，三项原样各归其位。
    expect(result.usage).toEqual({
      inputTokens: 12,
      outputTokens: 30,
      cacheReadTokens: 100,
      cacheWriteTokens: 7,
    });
    expect(result.reasoningReplay).toEqual({
      wire: 'anthropic-messages',
      model: 'claude-x',
      items: [
        { type: 'thinking', thinking: '先看', signature: 'sig-1' },
        { type: 'text' },
        { type: 'tool_use', id: 'toolu_1' },
      ],
    });
  });

  it('请求打到 /v1/messages，凭证走 x-api-key，版本头钉死，不带 Bearer；已带 /v1 的根地址不重复补', async () => {
    const plain = fakeFetch([{ chunks: STREAM }]);
    const versioned = fakeFetch([{ chunks: STREAM }]);

    await call(plain);
    await call(versioned, { baseUrl: 'https://anthropic.test.local/api/v1/' });

    expect(plain.urls).toEqual(['https://anthropic.test.local/v1/messages']);
    expect(versioned.urls).toEqual(['https://anthropic.test.local/api/v1/messages']);
    expect(plain.headers[0]?.['x-api-key']).toBe(FAKE_KEY);
    expect(plain.headers[0]?.['anthropic-version']).toBe('2023-06-01');
    expect(plain.headers[0]).not.toHaveProperty('authorization');
    expect(plain.bodies[0]).toMatchObject({ model: 'claude-x', stream: true });
  });

  it('凭证头声明为 authorization 时走 Bearer，不再发 x-api-key', async () => {
    const fetchImpl = fakeFetch([{ chunks: STREAM }]);

    await call(fetchImpl, { credentialHeader: 'authorization' });

    expect(fetchImpl.headers[0]?.authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(fetchImpl.headers[0]).not.toHaveProperty('x-api-key');
  });

  it('无认证的渠道不发凭证头', async () => {
    const fetchImpl = fakeFetch([{ chunks: STREAM }]);

    await call(fetchImpl, { apiKey: '', auth: 'none' });

    expect(fetchImpl.headers[0]).not.toHaveProperty('x-api-key');
  });

  it('非流式、单轮补全与模型目录各走对应路径并归一', async () => {
    const message = {
      id: 'msg_2',
      type: 'message',
      content: [{ type: 'text', text: '标题' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 3, output_tokens: 1 },
    };
    const fetchImpl = fakeFetch([
      { json: message },
      { json: message },
      { json: { data: [{ id: 'claude-x', display_name: 'Claude X', max_input_tokens: 200000 }] } },
    ]);
    const transport = transportOf(fetchImpl);

    const complete = await transport.complete?.(
      {
        model: 'claude-x',
        messages: messagesOf([{ type: 'user.message', text: '你好' }]),
        stream: false,
      },
      { attempt: 1 },
    );
    const prompt = await transport.completePrompt?.(
      { model: 'claude-x', prompt: '起标题', maxOutputTokens: 1 },
      { attempt: 1 },
    );
    const models = await transport.listModels?.({ attempt: 1 });

    expect(complete).toMatchObject({ text: '标题', stopReason: 'end_turn' });
    expect(prompt).toBe('标题');
    expect(models).toEqual([{ id: 'claude-x', displayName: 'Claude X', contextWindow: 200000 }]);
    expect(fetchImpl.urls.slice(2)).toEqual(['https://anthropic.test.local/v1/models']);
    expect(fetchImpl.bodies[1]).toMatchObject({ max_tokens: 1 });
  });
});

describe('Anthropic Messages 传输层：失败分级', () => {
  function errorBody(type: string, message: string): string {
    return JSON.stringify({ type: 'error', error: { type, message } });
  }

  it('429 限流按退避重试后成功', async () => {
    const fetchImpl = fakeFetch([
      { status: 429, body: errorBody('rate_limit_error', 'slow down') },
      { chunks: STREAM },
    ]);

    const outcome = await call(fetchImpl);

    expect(outcome.attempts).toBe(2);
    expect(outcome.retries[0]?.category).toBe('rate-limit');
  });

  it('402 余额不足一次即终止，类别为额度耗尽，错误类型原样作码，消息里的凭证被脱敏', async () => {
    const fetchImpl = fakeFetch([
      { status: 402, body: errorBody('billing_error', `key ${FAKE_KEY} has no credit`) },
    ]);

    const thrown = await call(fetchImpl).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(fetchImpl.urls).toHaveLength(1);
    expect(isModelError(thrown)).toBe(true);
    expect((thrown as ModelError).category).toBe('quota-exhausted');
    expect((thrown as ModelError).code).toBe('billing_error');
    expect((thrown as ModelError).message).not.toContain(FAKE_KEY);
  });

  it('401 鉴权失败不重试', async () => {
    const fetchImpl = fakeFetch([
      { status: 401, body: errorBody('authentication_error', 'invalid x-api-key') },
    ]);

    const thrown = await call(fetchImpl).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(fetchImpl.urls).toHaveLength(1);
    expect((thrown as ModelError).category).toBe('auth');
  });

  it('流中途的 error 事件没有状态码，按错误类型判为过载并重试', async () => {
    const fetchImpl = fakeFetch([
      {
        chunks: [
          STREAM[0],
          { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
        ],
      },
      { chunks: STREAM },
    ]);

    const outcome = await call(fetchImpl);

    expect(outcome.attempts).toBe(2);
    expect(outcome.retries[0]?.category).toBe('overloaded');
  });

  it('连接层失败挖出 errno 判为网络中断', async () => {
    const reset = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
    });
    const fetchImpl = fakeFetch([{ throws: reset }, { chunks: STREAM }]);

    const outcome = await call(fetchImpl);

    expect(outcome.retries[0]?.category).toBe('network');
    expect(outcome.retries[0]?.code).toBe('ECONNRESET');
  });

  it('流被中止时抛被中止的错误，不假装收到完整响应', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = fakeFetch([{ chunks: STREAM.slice(0, 3) }]);

    const chunks = transportOf(fetchImpl).stream?.(
      {
        model: 'claude-x',
        messages: messagesOf([{ type: 'user.message', text: '你好' }]),
        stream: true,
      },
      { attempt: 1, signal: controller.signal },
    );
    const error = await (async () => {
      try {
        const seen: unknown[] = [];
        for await (const chunk of chunks ?? []) {
          seen.push(chunk);
        }
        return seen;
      } catch (caught: unknown) {
        return caught;
      }
    })();

    expect(error).toBeInstanceOf(AnthropicEndpointError);
    expect((error as AnthropicEndpointError).code).toBe('MODEL_ABORTED');
  });
});
