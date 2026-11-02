import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestMemoryRerank } from '@/rerank-model.js';
afterEach(() => vi.unstubAllGlobals());
const binding = {
  profile: { baseUrl: 'http://127.0.0.1:4010/v1', remoteModelId: 'ranker', auth: 'bearer' },
  apiKey: 'secret',
};
describe('记忆重排协议', () => {
  it('按原始索引还原分数并传递取消信号与渠道认证', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            results: [
              { index: 1, relevance_score: 0.9 },
              { index: 0, relevance_score: 0.1 },
            ],
          }),
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const signal = new AbortController().signal;
    const scores = await requestMemoryRerank(
      binding as never,
      { query: 'q', documents: ['a', 'b'] },
      signal,
    );
    expect(scores).toEqual([0.1, 0.9]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:4010/v1/rerank');
    expect(init.signal).toBe(signal);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer secret' });
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'ranker',
      query: 'q',
      documents: ['a', 'b'],
      top_n: 2,
      return_documents: false,
    });
  });
  it.each([
    [{ index: 0, relevance_score: 1 }],
    [
      { index: 0, relevance_score: 1 },
      { index: 0, relevance_score: 2 },
    ],
    [
      { index: -1, relevance_score: 1 },
      { index: 1, relevance_score: 2 },
    ],
    [
      { index: 0, relevance_score: '1' },
      { index: 1, relevance_score: 2 },
    ],
  ])('拒绝不完整或非法响应 %j', async (...results) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ results }))),
    );
    await expect(
      requestMemoryRerank(binding as never, { query: 'q', documents: ['a', 'b'] }),
    ).rejects.toThrow();
  });
});

it('无认证渠道不发送凭据，HTTP 失败不读取或回显远端正文', async () => {
  const fetchMock = vi.fn(async () => new Response('secret remote body', { status: 503 }));
  vi.stubGlobal('fetch', fetchMock);
  await expect(
    requestMemoryRerank({ ...binding, profile: { ...binding.profile, auth: 'none' } } as never, {
      query: 'q',
      documents: ['a', 'b'],
    }),
  ).rejects.toThrow('rerank-http-503');
  const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
  expect(init.headers).not.toHaveProperty('Authorization');
});
