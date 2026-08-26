import { describe, expect, it } from 'vitest';

import { createEmbeddingProvider, createOrganizerCompletion } from '@/model-ports';

const PROFILE = {
  id: 'memory-model',
  displayName: 'Memory model',
  baseUrl: 'http://127.0.0.1:8080/v1',
  model: 'memory-model',
  fillUsage: [],
};

describe('记忆模型端口', () => {
  it('embedding 使用专用端点并校验向量', async () => {
    const requests: { url: string; body: unknown }[] = [];
    const provider = createEmbeddingProvider(PROFILE, 'secret', {
      fetchImpl: async (input, init) => {
        requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
        return new Response(
          JSON.stringify({
            data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3, 0.4] }],
          }),
        );
      },
    });

    await expect(provider.embed(['甲', '乙'])).resolves.toEqual([
      [0.1, 0.2],
      [0.3, 0.4],
    ]);
    expect(requests).toEqual([
      {
        url: 'http://127.0.0.1:8080/v1/embeddings',
        body: { model: 'memory-model', input: ['甲', '乙'] },
      },
    ]);

    await expect(
      createEmbeddingProvider(PROFILE, 'secret', {
        fetchImpl: async () => new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] })),
      }).embed(['甲', '乙']),
    ).rejects.toThrow(/返回 1 个向量.*2 段文本/u);
  });

  it('embedding 把单次召回的中止信号传给实际请求', async () => {
    const controller = new AbortController();
    let received: AbortSignal | null | undefined;
    const provider = createEmbeddingProvider(PROFILE, 'secret', {
      fetchImpl: async (_input, init) => {
        received = init?.signal;
        return new Response(JSON.stringify({ data: [{ embedding: [0.1] }] }));
      },
    });

    await provider.embed(['甲'], controller.signal);

    expect(received).toBe(controller.signal);
  });

  it('embedding 合并宿主与单次调用信号，并在缺少调用信号时沿用宿主信号', async () => {
    const host = new AbortController();
    const invocation = new AbortController();
    const received: AbortSignal[] = [];
    const provider = createEmbeddingProvider(PROFILE, 'secret', {
      signal: host.signal,
      fetchImpl: async (_input, init) => {
        received.push(init?.signal as AbortSignal);
        return new Response(JSON.stringify({ data: [{ embedding: [0.1] }] }));
      },
    });

    await provider.embed(['甲']);
    await provider.embed(['乙'], invocation.signal);
    invocation.abort();

    expect(received[0]).toBe(host.signal);
    expect(received[1]).not.toBe(host.signal);
    expect(received[1]?.aborted).toBe(true);
  });

  it('embedding 缓存身份包含实际端点和模型，档案原位换模型后不会复用旧向量', () => {
    const first = createEmbeddingProvider(PROFILE, 'secret');
    const changed = createEmbeddingProvider(
      { ...PROFILE, baseUrl: 'http://127.0.0.1:8081/v1', model: 'memory-model-v2' },
      'secret',
    );

    expect(changed.id).not.toBe(first.id);
  });

  it('整理模型使用聊天端点，非成功响应与空正文明确失败', async () => {
    const complete = createOrganizerCompletion(PROFILE, 'secret', {
      fetchImpl: async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: '[]' } }] })),
    });
    await expect(complete('整理')).resolves.toBe('[]');

    const failed = createOrganizerCompletion(PROFILE, 'secret', {
      fetchImpl: async () => new Response('拒绝', { status: 401 }),
    });
    await expect(failed('整理')).rejects.toThrow(/401/u);
  });

  it('模型端口拒绝畸形 JSON、缺失字段、无效向量和数量不匹配', async () => {
    for (const body of ['{', '{}', '{"data":[{"embedding":[0.1,"x"]}]}']) {
      const provider = createEmbeddingProvider(PROFILE, 'secret', {
        fetchImpl: async () => new Response(body),
      });
      await expect(provider.embed(['甲'])).rejects.toThrow();
    }

    for (const body of [
      '{',
      '{}',
      '{"choices":[]}',
      '{"choices":[{"message":{"content":"   "}}]}',
    ]) {
      const complete = createOrganizerCompletion(PROFILE, 'secret', {
        fetchImpl: async () => new Response(body),
      });
      await expect(complete('整理')).rejects.toThrow();
    }
  });

  it('整理请求带鉴权、固定采样参数和宿主中止信号', async () => {
    const controller = new AbortController();
    const invocation = new AbortController();
    let request: RequestInit | undefined;
    const complete = createOrganizerCompletion(PROFILE, 'secret', {
      signal: controller.signal,
      fetchImpl: async (_input, init) => {
        request = init;
        return new Response(JSON.stringify({ choices: [{ message: { content: '[]' } }] }));
      },
    });

    await complete('整理', invocation.signal);

    expect(request?.signal).not.toBe(controller.signal);
    expect(request?.signal).not.toBe(invocation.signal);
    invocation.abort();
    expect(request?.signal?.aborted).toBe(true);
    expect(request?.headers).toMatchObject({ Authorization: 'Bearer secret' });
    expect(JSON.parse(String(request?.body))).toMatchObject({
      model: 'memory-model',
      temperature: 0,
      messages: [{ role: 'user', content: '整理' }],
    });
  });
});
