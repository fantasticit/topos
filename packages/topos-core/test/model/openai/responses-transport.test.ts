/**
 * 线上形状的分派：官方主机走 `/v1/responses`，其余仍走 chat completions。
 *
 * 假 `fetch` 记录**请求地址**，不出网。判据是「请求真的打到了哪条路径」，
 * 而不是某个内部函数被调了——后者验不出地址判定错把本地反代切过去。
 */
import { describe, expect, it } from 'vitest';

import { createModelClient } from '@/model/client';
import { OpenAIEndpointError, createOpenAITransport } from '@/model/openai/index';
import type { ModelStreamChunk, TransportRequest } from '@/model/types';

import { messagesOf } from '../support';
import { fakeFetch, textStream, type FakeFetch } from './support';

const FAKE_KEY = 'sk-fake0000111122223333444455556666';

function transportOf(baseUrl: string, fetchImpl: FakeFetch, extra: Record<string, unknown> = {}) {
  return createOpenAITransport({
    baseUrl,
    apiKey: FAKE_KEY,
    fetch: fetchImpl as unknown as typeof fetch,
    ...extra,
  });
}

function requestOf(extra: Partial<TransportRequest> = {}): TransportRequest {
  return {
    model: 'm-1',
    messages: messagesOf([{ type: 'user.message', text: '你好' }]),
    stream: true,
    ...extra,
  };
}

const USAGE = {
  input_tokens: 10,
  input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
  output_tokens: 2,
  output_tokens_details: { reasoning_tokens: 0 },
  total_tokens: 12,
};

const RESPONSE_EVENTS = [
  { type: 'response.created', sequence_number: 1, response: { id: 'resp_1', output: [] } },
  {
    type: 'response.output_text.delta',
    sequence_number: 2,
    item_id: 'msg_1',
    output_index: 0,
    delta: '好的',
  },
  {
    type: 'response.completed',
    sequence_number: 3,
    response: { id: 'resp_1', status: 'completed', output: [], usage: USAGE },
  },
];

const RESPONSE_JSON = {
  id: 'resp_2',
  object: 'response',
  status: 'completed',
  output: [
    {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: '标题', annotations: [] }],
    },
  ],
  usage: USAGE,
};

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

describe('按端点地址选线上形状', () => {
  it('官方地址：流式、非流式、单轮补全都打到 /v1/responses，结果照常归一', async () => {
    const fetchImpl = fakeFetch([
      { chunks: RESPONSE_EVENTS },
      { json: RESPONSE_JSON },
      { json: RESPONSE_JSON },
    ]);
    const transport = transportOf('https://api.openai.com/v1', fetchImpl);

    const outcome = await createModelClient({ transport }).call({
      model: 'm-1',
      messages: messagesOf([{ type: 'user.message', text: '你好' }]),
    });
    const complete = await transport.complete?.(requestOf({ stream: false }), { attempt: 1 });
    const prompt = await transport.completePrompt?.(
      { model: 'm-1', prompt: '起个标题', maxOutputTokens: 1 },
      {
        attempt: 1,
      },
    );

    expect(fetchImpl.urls).toEqual([
      'https://api.openai.com/v1/responses',
      'https://api.openai.com/v1/responses',
      'https://api.openai.com/v1/responses',
    ]);
    expect(outcome.result.text).toBe('好的');
    expect(complete?.text).toBe('标题');
    expect(prompt).toBe('标题');
    expect(fetchImpl.bodies[2]?.input).toBe('起个标题');
    expect(fetchImpl.bodies[2]?.max_output_tokens).toBe(16);
    expect(fetchImpl.bodies[2]?.store).toBe(false);
  });

  it('区域子域同样走 Responses', async () => {
    const fetchImpl = fakeFetch([{ chunks: RESPONSE_EVENTS }]);

    await drain(
      transportOf('https://eu.api.openai.com/v1', fetchImpl).stream?.(requestOf(), {
        attempt: 1,
      }),
    );

    expect(fetchImpl.urls).toEqual(['https://eu.api.openai.com/v1/responses']);
  });

  it('本机地址仍走 chat completions，路径里带 openai 字样也一样', async () => {
    const local = fakeFetch([{ chunks: textStream() }]);
    const proxied = fakeFetch([{ chunks: textStream() }]);

    await drain(
      transportOf('http://127.0.0.1:11434/v1', local).stream?.(requestOf(), {
        attempt: 1,
      }),
    );
    await drain(
      transportOf('http://127.0.0.1/openai/v1', proxied).stream?.(requestOf(), {
        attempt: 1,
      }),
    );

    expect(local.urls).toEqual(['http://127.0.0.1:11434/v1/chat/completions']);
    expect(proxied.urls).toEqual(['http://127.0.0.1/openai/v1/chat/completions']);
  });

  it('显式 wireApi 覆盖地址给出的缺省值', async () => {
    const fetchImpl = fakeFetch([{ chunks: textStream() }]);

    await drain(
      transportOf('https://api.openai.com/v1', fetchImpl, { wireApi: 'chat-completions' }).stream?.(
        requestOf(),
        { attempt: 1 },
      ),
    );

    expect(fetchImpl.urls).toEqual(['https://api.openai.com/v1/chat/completions']);
  });

  it('向量与模型目录不受影响', async () => {
    const fetchImpl = fakeFetch([
      { json: { object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.1] }] } },
      { json: { object: 'list', data: [{ id: 'm-1', object: 'model' }] } },
    ]);
    const transport = transportOf('https://api.openai.com/v1', fetchImpl);

    await transport.embed?.({ model: 'e-1', input: ['甲'] }, { attempt: 1 });
    await transport.listModels?.({ attempt: 1 });

    expect(fetchImpl.urls).toEqual([
      'https://api.openai.com/v1/embeddings',
      'https://api.openai.com/v1/models',
    ]);
  });

  it('Responses 流被中止时抛被中止的错误，不假装收到完整响应', async () => {
    const controller = new AbortController();
    const fetchImpl = fakeFetch([{ chunks: RESPONSE_EVENTS.slice(0, 2) }]);
    controller.abort();

    const error = await drain(
      transportOf('https://api.openai.com/v1', fetchImpl).stream?.(requestOf(), {
        attempt: 1,
        signal: controller.signal,
      }),
    );

    expect(error).toBeInstanceOf(OpenAIEndpointError);
    expect((error as OpenAIEndpointError).code).toBe('MODEL_ABORTED');
  });
});
