import { describe, expect, it } from 'vitest';

import {
  createEmbeddingProvider,
  createPromptCompletion,
  embeddingProviderFor,
  promptCompletionFor,
} from '@/composition/auxiliary-model-port';
import {
  EMPTY_MODEL_DOC,
  selectModelBinding,
  upsertModelProfile,
} from '@/composition/model-profiles';

const PROFILE = {
  id: 'auxiliary-model',
  displayName: 'Auxiliary model',
  baseUrl: 'http://127.0.0.1:8080/v1',
  model: 'auxiliary-model',
  fillUsage: [],
};

describe('辅助模型外发', () => {
  it('没有绑定就没有端口，绑定后两个端口复用同一份模型档案', () => {
    expect(embeddingProviderFor(EMPTY_MODEL_DOC, 'embedding')).toBeUndefined();
    expect(promptCompletionFor(EMPTY_MODEL_DOC, 'organizer')).toBeUndefined();
    const configured = selectModelBinding(
      selectModelBinding(
        upsertModelProfile(EMPTY_MODEL_DOC, PROFILE, 'secret'),
        'embedding',
        PROFILE.id,
      )!,
      'organizer',
      PROFILE.id,
    )!;

    expect(embeddingProviderFor(configured, 'embedding')).toBeDefined();
    expect(promptCompletionFor(configured, 'organizer')).toBeDefined();
  });

  it('embedding 使用专用端点、闭入凭据并校验向量数量', async () => {
    const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
    const provider = createEmbeddingProvider(PROFILE, 'secret', {
      fetchImpl: async (input, init) => {
        requests.push({ url: String(input), init });
        return new Response(
          JSON.stringify({ data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3, 0.4] }] }),
        );
      },
    });

    await expect(provider.embed(['甲', '乙'])).resolves.toEqual([
      [0.1, 0.2],
      [0.3, 0.4],
    ]);
    expect(requests[0]?.url).toBe('http://127.0.0.1:8080/v1/embeddings');
    expect(requests[0]?.init?.headers).toMatchObject({ Authorization: 'Bearer secret' });
    await expect(
      createEmbeddingProvider(PROFILE, 'secret', {
        fetchImpl: async () => new Response(JSON.stringify({ data: [{ embedding: [0.1] }] })),
      }).embed(['甲', '乙']),
    ).rejects.toThrow(/1.*2/u);
  });

  it('聊天补全固定采样参数，并合并宿主与单次调用的中止信号', async () => {
    const host = new AbortController();
    const invocation = new AbortController();
    let request: RequestInit | undefined;
    const complete = createPromptCompletion(PROFILE, 'secret', {
      signal: host.signal,
      fetchImpl: async (_input, init) => {
        request = init;
        return new Response(JSON.stringify({ choices: [{ message: { content: '[]' } }] }));
      },
    });

    await expect(complete('整理', invocation.signal)).resolves.toBe('[]');
    expect(request?.signal).not.toBe(host.signal);
    invocation.abort();
    expect(request?.signal?.aborted).toBe(true);
    expect(JSON.parse(String(request?.body))).toMatchObject({
      model: 'auxiliary-model',
      temperature: 0,
      messages: [{ role: 'user', content: '整理' }],
    });
  });

  it('向量端口身份包含端点与模型，单次中止信号原样传入请求', async () => {
    const invocation = new AbortController();
    let received: AbortSignal | null | undefined;
    const provider = createEmbeddingProvider(PROFILE, 'secret', {
      fetchImpl: async (_input, init) => {
        received = init?.signal;
        return new Response(JSON.stringify({ data: [{ embedding: [0.1] }] }));
      },
    });

    await provider.embed(['甲'], invocation.signal);

    expect(received).toBe(invocation.signal);
    expect(
      createEmbeddingProvider(
        { ...PROFILE, baseUrl: 'http://127.0.0.1:8081/v1', model: 'auxiliary-model-v2' },
        'secret',
      ).id,
    ).not.toBe(provider.id);
  });

  it('畸形回包与非成功响应明确失败', async () => {
    for (const body of ['{', '{}', '{"data":[{"embedding":[0.1,"x"]}]}']) {
      await expect(
        createEmbeddingProvider(PROFILE, 'secret', {
          fetchImpl: async () => new Response(body),
        }).embed(['甲']),
      ).rejects.toThrow();
    }
    for (const body of [
      '{',
      '{}',
      '{"choices":[]}',
      '{"choices":[{"message":{"content":"   "}}]}',
    ]) {
      await expect(
        createPromptCompletion(PROFILE, 'secret', {
          fetchImpl: async () => new Response(body),
        })('整理'),
      ).rejects.toThrow();
    }
    await expect(
      createPromptCompletion(PROFILE, 'secret', {
        fetchImpl: async () => new Response('拒绝', { status: 401 }),
      })('整理'),
    ).rejects.toThrow(/401/u);
  });
});
