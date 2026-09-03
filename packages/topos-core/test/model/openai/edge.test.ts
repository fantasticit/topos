import { describe, expect, it, vi } from 'vitest';

import { ModelError, isModelError } from '@/model/types';
import {
  OpenAIEndpointError,
  connectionCodeOf,
  createOpenAITransport,
  retryAfterMsOf,
  toEndpointError,
} from '@/model/openai/index';

import { messagesOf } from '../support';
import { chunkOf, fakeFetch, usageChunkOf, wireUsage, type FakeFetch } from './support';

/**
 * 边角，但每一条都对应一次会真的发生的失败。
 *
 * 这些分支平时不走，正因为如此它们坏了也没人知道——而它们坏掉的那天，
 * 恰好是端点已经出问题的那天。
 */
const FAKE_KEY = 'sk-fake0000111122223333444455556666';

function transportOf(fetchImpl: FakeFetch, extra: Record<string, unknown> = {}) {
  return createOpenAITransport({
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: FAKE_KEY,
    fetch: fetchImpl as unknown as typeof fetch,
    ...extra,
  });
}

const request = {
  model: 'topos-test-model',
  messages: messagesOf([{ type: 'user.message' as const, text: '干活' }]),
  stream: true as const,
};

async function drain(chunks: AsyncIterable<unknown> | undefined): Promise<unknown[]> {
  const collected: unknown[] = [];
  for await (const chunk of chunks ?? []) {
    collected.push(chunk);
  }
  return collected;
}

describe('重试提示的三种写法', () => {
  const headersOf = (record: Record<string, string>): Headers => new Headers(record);

  it('HTTP 日期形式换算成"从现在起还要等多久"', () => {
    const at = new Date(Date.now() + 45_000).toUTCString();

    const ms = retryAfterMsOf(headersOf({ 'retry-after': at })) ?? 0;

    // 日期精度到秒，误差容一秒。
    expect(ms).toBeGreaterThan(43_000);
    expect(ms).toBeLessThanOrEqual(46_000);
  });

  it('已经过去的日期算作零，而不是一个负数——负数会被当成"没给提示"', () => {
    const past = new Date(Date.now() - 60_000).toUTCString();

    expect(retryAfterMsOf(headersOf({ 'retry-after': past }))).toBe(0);
  });

  it('认不出的提示退回自己的退避曲线，而不是按一个解析错的数字等待', () => {
    // 头部只能装 ByteString，所以这里用一个合法但无意义的 ASCII 值。
    expect(retryAfterMsOf(headersOf({ 'retry-after': 'soon-ish' }))).toBeUndefined();
    expect(retryAfterMsOf(headersOf({}))).toBeUndefined();
    expect(retryAfterMsOf(undefined)).toBeUndefined();
  });
});

describe('错误映射的其余入口', () => {
  it('本包自己的错误原样放行——再包一层只会把身份埋掉', () => {
    const own = new ModelError('MODEL_USAGE_MISSING', '缺用量');

    expect(toEndpointError(own, { apiKey: FAKE_KEY })).toBe(own);
  });

  it('不是 SDK 抛的东西也要脱敏，且带得出码的仍然带上码', () => {
    const raw = Object.assign(new Error(`boom, api key: ${FAKE_KEY}`), { code: 'EPIPE' });

    const mapped = toEndpointError(raw, { apiKey: FAKE_KEY }) as OpenAIEndpointError;

    expect(mapped.code).toBe('EPIPE');
    expect(mapped.message).not.toContain(FAKE_KEY);
  });

  it('压根不是错误对象的东西也接得住', () => {
    const mapped = toEndpointError('传输层返回了一个字符串', {
      apiKey: FAKE_KEY,
    }) as OpenAIEndpointError;

    expect(mapped.message).toBe('传输层返回了一个字符串');
    expect(mapped.code).toBeUndefined();
  });

  it('cause 链上没有 errno 形状的码时不硬凑一个', () => {
    expect(connectionCodeOf(Object.assign(new Error('x'), { code: 'lowercase' }))).toBeUndefined();
    expect(connectionCodeOf(undefined)).toBeUndefined();
  });
});

describe('装配选项确实落到请求上', () => {
  it('缺地址拒绝装配，且消息点名缺的是它', () => {
    const missingUrl = (() => {
      try {
        return createOpenAITransport({ baseUrl: '  ', apiKey: FAKE_KEY });
      } catch (error: unknown) {
        return error;
      }
    })();

    expect(isModelError(missingUrl, 'MODEL_TRANSPORT_UNUSABLE')).toBe(true);
    expect((missingUrl as Error).message).toContain('baseUrl');
  });

  it('JavaScript 调用方遗漏 apiKey 时返回结构化配置错误，而不是裸 TypeError', () => {
    const missingKey = (() => {
      try {
        return createOpenAITransport({ baseUrl: 'http://127.0.0.1:1/v1' } as never);
      } catch (error: unknown) {
        return error;
      }
    })();

    expect(isModelError(missingKey, 'MODEL_TRANSPORT_UNUSABLE')).toBe(true);
    expect((missingKey as Error).message).toContain('apiKey');
  });

  /**
   * **没有凭证不是装配失败。**
   *
   * 本地端点（Ollama、LM Studio、vLLM）不校验凭据；把凭证当必填等于把它们整类挡在
   * 门外。放行的同时**不发那个头**：发一个 `Bearer ` 空值，等于告诉端点"我带了凭据，
   * 只是它是空的"——那是两件不同的事，而有些端点对前者的回答是 401。
   */
  it('没有凭证照样装得起来，且请求里根本不带鉴权头', async () => {
    const fetchImpl = fakeFetch([
      { chunks: [chunkOf({ content: '好' }, { finishReason: 'stop' })] },
    ]);
    // 环境里恰好躺着一份别的项目的凭证时，SDK 默认会去捡它。放开"凭证必填"之后
    // 这条要重新验一遍：不带鉴权头，且带的绝不是环境里那一份。
    vi.stubEnv('OPENAI_API_KEY', 'not-a-real-key-from-env');
    try {
      const transport = createOpenAITransport({
        baseUrl: 'http://127.0.0.1:1/v1',
        apiKey: '',
        fetch: fetchImpl as unknown as typeof fetch,
      });

      await drain(transport.stream?.(request, { attempt: 1 }));
    } finally {
      vi.unstubAllEnvs();
    }

    expect(fetchImpl.headers[0]?.authorization).toBeUndefined();
    expect(JSON.stringify(fetchImpl.headers[0])).not.toContain('not-a-real-key-from-env');
  });

  it('给了凭证就照常带上——上一条不能是"任何时候都不发头"', async () => {
    const fetchImpl = fakeFetch([
      { chunks: [chunkOf({ content: '好' }, { finishReason: 'stop' })] },
    ]);

    await drain(transportOf(fetchImpl).stream?.(request, { attempt: 1 }));

    expect(fetchImpl.headers[0]?.authorization).toBe(`Bearer ${FAKE_KEY}`);
  });

  /**
   * **非空但解析不了的地址，此前一路放行到 SDK。**
   *
   * `requireConfig` 只判「是不是非空字符串」，于是 `api.example` 这种没有协议头的写法
   * 过得去，随后 SDK 自己 `new URL()` 抛一句光秃秃的 `Invalid URL`——不说是哪个字段、
   * 哪个档案、期望长什么样。实测就是这么现形的：用户配了一个档案，界面上一条红色的
   * `Invalid URL`，而他无从知道该去改哪儿。
   *
   * 判据同时钉住**消息里要有 `baseUrl` 三个字**：只断言"抛了"的话，把它改成任何一条
   * 别的拒绝都照样绿，而模型端点配错正是最需要说清楚的那一类。
   */
  it('地址非空但解析不出来时当场拒，且点名是 baseUrl 而不是抛一句 Invalid URL', () => {
    for (const bad of ['api.example', '127.0.0.1:1234', '/v1', 'http://', '://x']) {
      const thrown = (() => {
        try {
          return createOpenAITransport({ baseUrl: bad, apiKey: 'k' });
        } catch (error: unknown) {
          return error;
        }
      })();

      expect(isModelError(thrown, 'MODEL_TRANSPORT_UNUSABLE'), `${bad} 应当被拒`).toBe(true);
      expect((thrown as Error).message).toContain('baseUrl');
    }
  });

  it('协议不是 http(s) 的一样拒——SDK 不会走那些协议，放过去只是把失败推后', () => {
    for (const bad of ['ftp://x/v1', 'file:///tmp/v1', 'ws://127.0.0.1/v1']) {
      const thrown = (() => {
        try {
          return createOpenAITransport({ baseUrl: bad, apiKey: 'k' });
        } catch (error: unknown) {
          return error;
        }
      })();

      expect(isModelError(thrown, 'MODEL_TRANSPORT_UNUSABLE'), `${bad} 应当被拒`).toBe(true);
    }
  });

  it('正常的地址照过——这条对照没有的话，上面两条在"什么都拒"时也成立', () => {
    expect(() =>
      createOpenAITransport({ baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k' }),
    ).not.toThrow();
    expect(() =>
      createOpenAITransport({ baseUrl: 'https://127.0.0.1/v1/', apiKey: 'k' }),
    ).not.toThrow();
  });

  it('自定义请求头随每次请求发出——网关的路由头靠它', () => {
    const fetchImpl = fakeFetch([
      {
        chunks: [
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
        ],
      },
    ]);

    return drain(
      transportOf(fetchImpl, {
        defaultHeaders: { 'x-topos-route': 'smoke' },
        timeoutMs: 1_000,
      }).stream?.(request, { attempt: 1 }),
    ).then(() => {
      expect(fetchImpl.headers[0]?.['x-topos-route']).toBe('smoke');
    });
  });

  it('输出上限字段名与流式用量开关都能被端点特性覆盖', async () => {
    const fetchImpl = fakeFetch([
      {
        chunks: [
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
        ],
      },
    ]);

    await drain(
      transportOf(fetchImpl, {
        maxTokensField: 'max_completion_tokens',
        includeUsage: false,
      }).stream?.({ ...request, maxOutputTokens: 64 }, { attempt: 1 }),
    );

    expect(fetchImpl.bodies[0]?.max_completion_tokens).toBe(64);
    expect('stream_options' in (fetchImpl.bodies[0] ?? {})).toBe(false);
  });

  it('原始分块的旁路出口拿到的是端点原样发来的东西', async () => {
    const raw: unknown[] = [];
    const fetchImpl = fakeFetch([
      {
        chunks: [
          chunkOf({ content: 'a' }),
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
        ],
      },
    ]);

    await drain(
      transportOf(fetchImpl, { onRawChunk: (chunk: unknown) => raw.push(chunk) }).stream?.(
        request,
        {
          attempt: 1,
        },
      ),
    );

    expect(raw).toHaveLength(3);
    expect((raw[0] as { object: string }).object).toBe('chat.completion.chunk');
  });

  it('声明缓存量记在输入量之外时，传输层不再做减法', async () => {
    const fetchImpl = fakeFetch([
      {
        chunks: [
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf(wireUsage({ prompt: 120, completion: 3, cached: 3968, cacheWrite: 0 })),
        ],
      },
    ]);

    const chunks = await drain(
      transportOf(fetchImpl, { cachedTokensIncludedInPrompt: false }).stream?.(request, {
        attempt: 1,
      }),
    );

    expect((chunks.at(-1) as { usage: { inputTokens: number } }).usage.inputTokens).toBe(120);
  });
});

describe('流被中止：SDK 静默收尾，我们不许跟着装作没事', () => {
  it('中止发生在流中途时报错，而不是把半截响应当成完整的', async () => {
    const controller = new AbortController();
    // 端点还没发完就被中止：SDK 的流会**静默结束**（它把中止当成正常收尾）。
    const body = new ReadableStream<Uint8Array>({
      pull(streamController) {
        streamController.enqueue(
          new TextEncoder().encode(`data: ${JSON.stringify(chunkOf({ content: '半' }))}\n\n`),
        );
        controller.abort();
        streamController.close();
      },
    });
    const fetchImpl = (async () =>
      new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })) as unknown as FakeFetch;

    const thrown = await drain(
      transportOf(fetchImpl).stream?.(request, { attempt: 1, signal: controller.signal }),
    ).catch((error: unknown) => error);

    // 结局只许有一个：一次可被识别的中止，而不是一段"看起来完整"的半截响应。
    // 抛出的到底来自 SDK 的中止错误，还是来自流悄悄收尾后我们自己的兜底检查，
    // 对调用方没有区别——两条路都归到同一个码上，这正是这条断言要钉的东西。
    expect(thrown).toBeInstanceOf(OpenAIEndpointError);
    expect((thrown as OpenAIEndpointError).code).toBe('MODEL_ABORTED');
    expect(Array.isArray(thrown)).toBe(false);
  });
});

describe('非流式响应的边角', () => {
  const completionOf = (message: Record<string, unknown>, finishReason: string): unknown => ({
    id: 'chatcmpl-1',
    choices: [{ index: 0, message, finish_reason: finishReason }],
    usage: wireUsage({ cached: 0, cacheWrite: 0 }),
  });

  it('无入参的工具调用不伪造空对象，标识与名字缺失时也不崩', async () => {
    const fetchImpl = fakeFetch([
      {
        json: completionOf(
          { role: 'assistant', tool_calls: [{ type: 'function', function: { arguments: '   ' } }] },
          'stop',
        ),
      },
    ]);

    const response = await transportOf(fetchImpl).complete?.(
      { ...request, stream: false },
      { attempt: 1 },
    );

    expect(response?.toolCalls).toEqual([{ callId: '', name: '' }]);
    // 端点说 stop 却发了工具调用：按工具调用记，否则这次调用会被静默丢弃。
    expect(response?.stopReason).toBe('tool_use');
  });

  it('认不出的终止原因记成「未知」并原样留痕——非流式与流式同一处置', async () => {
    const fetchImpl = fakeFetch([
      { json: completionOf({ role: 'assistant', content: 'ok' }, 'insufficient_system_resource') },
    ]);

    const response = await transportOf(fetchImpl).complete?.(
      { ...request, stream: false },
      { attempt: 1 },
    );

    // 两条路不能有两套判定标准：流式那边已经如此（test/model/openai/chunks.test.ts）。
    expect(response?.stopReason).toBe('unknown');
    expect(response?.rawStopReason).toBe('insufficient_system_resource');
    // 模型的回答照收——它已经答完了，不该因为一个认不出的字段被丢掉。
    expect(response?.text).toBe('ok');
    expect(response?.reasoning).toBe('');
  });

  it('说了 tool_calls 却一个调用都没给：折成「未知」并留原文，正文照收', async () => {
    const fetchImpl = fakeFetch([
      { json: completionOf({ role: 'assistant', content: '我答完了。' }, 'tool_calls') },
    ]);

    const response = await transportOf(fetchImpl).complete?.(
      { ...request, stream: false },
      { attempt: 1 },
    );

    // 两条路不能有两套判定标准：流式那边已经如此（test/model/openai/chunks.test.ts）。
    expect(response?.stopReason).toBe('unknown');
    expect(response?.rawStopReason).toBe('tool_calls');
    expect(response?.text).toBe('我答完了。');
    expect(response?.toolCalls).toEqual([]);
  });

  it('缓存命中量大于输入量：不做减法、按推断记账，并挂上只说一次的提醒', async () => {
    const fetchImpl = fakeFetch([
      {
        json: {
          id: 'chatcmpl-1',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
          ],
          usage: wireUsage({ prompt: 120, completion: 3, cached: 3968, cacheWrite: 0 }),
        },
      },
    ]);
    const transport = transportOf(fetchImpl);
    const call = async (): Promise<Record<string, unknown> | undefined> =>
      (await transport.complete?.({ ...request, stream: false }, { attempt: 1 })) as unknown as
        Record<string, unknown> | undefined;

    const first = await call();
    const second = await call();

    expect((first?.usage as { inputTokens: number }).inputTokens).toBe(120);
    expect(first?.cacheScopeNotice).toBe(true);
    // 闸门挂在传输层实例上：同一个端点说一遍就够了。
    expect((second?.usage as { inputTokens: number }).inputTokens).toBe(120);
    expect(second?.cacheScopeNotice).toBeUndefined();
  });

  it('端点根本没给终止原因时仍然什么都不报——那是「缺失」，不是「未知」', async () => {
    const fetchImpl = fakeFetch([{ json: completionOf({ role: 'assistant', content: 'ok' }, '') }]);

    const response = await transportOf(fetchImpl).complete?.(
      { ...request, stream: false },
      { attempt: 1 },
    );

    expect(response?.stopReason).toBeUndefined();
    expect(response?.rawStopReason).toBeUndefined();
  });

  it('另一种推理字段名在非流式响应上同样认得', async () => {
    const fetchImpl = fakeFetch([
      { json: completionOf({ role: 'assistant', content: 'ok', reasoning: '想了想' }, 'stop') },
    ]);

    const response = await transportOf(fetchImpl).complete?.(
      { ...request, stream: false },
      { attempt: 1 },
    );

    expect(response?.reasoning).toBe('想了想');
  });

  it('非流式路径上的端点失败同样被映射成可分级的错误', async () => {
    const fetchImpl = fakeFetch([
      { status: 429, body: JSON.stringify({ error: { message: '慢点' } }) },
    ]);

    const thrown = await transportOf(fetchImpl)
      .complete?.({ ...request, stream: false }, { attempt: 1 })
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(OpenAIEndpointError);
    expect((thrown as OpenAIEndpointError).status).toBe(429);
  });

  it('响应体畸形到没有 choices 时不崩，交出一个没有终止原因的结果让客户端报错', async () => {
    const fetchImpl = fakeFetch([{ json: { usage: wireUsage({ cached: 0, cacheWrite: 0 }) } }]);

    const response = await transportOf(fetchImpl, {
      cachedTokensIncludedInPrompt: true,
    }).complete?.({ ...request, stream: false }, { attempt: 1 });

    expect(response?.text).toBe('');
    expect(response?.stopReason).toBeUndefined();
    expect(response?.messageId).toBeUndefined();
  });

  it('非流式路径也把用量观测交给宿主', async () => {
    const observed: { reported: readonly string[] }[] = [];
    const fetchImpl = fakeFetch([
      { json: completionOf({ role: 'assistant', content: 'ok' }, 'stop') },
    ]);

    await transportOf(fetchImpl, {
      onUsage: (o: { reported: readonly string[] }) => observed.push(o),
    }).complete?.({ ...request, stream: false }, { attempt: 1 });

    expect(observed.at(-1)?.reported).toContain('prompt_tokens');
  });
});
