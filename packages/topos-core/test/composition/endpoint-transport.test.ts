/**
 * 渠道协议 → 传输层：选错形状的后果是拿着一种端点去发另一种形状的请求，端点整体拒绝。
 * 判据落在「请求真的打到了哪条路径」上。
 */
import { describe, expect, it } from 'vitest';

import { createEndpointTransport, probeEndpointGeneration } from '@/composition/endpoint-transport';

import { fakeFetch } from '../model/openai/support';

async function firstUrl(protocol: string | undefined): Promise<string | undefined> {
  const fetchImpl = fakeFetch([{ json: { data: [] } }]);
  await createEndpointTransport({
    protocol,
    baseUrl: 'http://127.0.0.1:8080',
    apiKey: 'k',
    fetch: fetchImpl as unknown as typeof fetch,
  }).listModels?.({ attempt: 1 });
  return fetchImpl.urls[0];
}

describe('按渠道协议挑传输层', () => {
  it('anthropic-messages 走 Messages 形状，缺省与 openai-compatible 走 OpenAI 形状', async () => {
    expect(await firstUrl('anthropic-messages')).toBe('http://127.0.0.1:8080/v1/models');
    expect(await firstUrl('openai-compatible')).toBe('http://127.0.0.1:8080/models');
    expect(await firstUrl(undefined)).toBe('http://127.0.0.1:8080/models');
  });
});

describe('最小生成探测', () => {
  async function probeWith(
    protocol: string,
    step: Parameters<typeof fakeFetch>[0][number],
  ): Promise<{ result: Awaited<ReturnType<typeof probeEndpointGeneration>>; calls: number }> {
    const fetchImpl = fakeFetch([step]);
    const result = await probeEndpointGeneration(
      {
        protocol,
        baseUrl: 'http://127.0.0.1:8080',
        apiKey: 'k',
        fetch: fetchImpl as unknown as typeof fetch,
      },
      'm',
    );
    return { result, calls: fetchImpl.urls.length };
  }

  it('真的发一次输出上限为 1 的生成，而不是读目录', async () => {
    const fetchImpl = fakeFetch([
      { json: { content: [{ type: 'text', text: '好' }], stop_reason: 'max_tokens' } },
    ]);
    const result = await probeEndpointGeneration(
      {
        protocol: 'anthropic-messages',
        baseUrl: 'http://127.0.0.1:8080',
        apiKey: 'k',
        fetch: fetchImpl as unknown as typeof fetch,
      },
      'm',
    );
    expect(result).toEqual({ reached: true });
    expect(fetchImpl.urls).toEqual(['http://127.0.0.1:8080/v1/messages']);
    expect(fetchImpl.bodies[0]).toMatchObject({ model: 'm', max_tokens: 1 });
  });

  it('凭据被拒与余额耗尽判为未连通，带回失败类别；只试一次', async () => {
    const auth = await probeWith('openai-compatible', {
      status: 401,
      body: JSON.stringify({ error: { message: 'bad key', code: 'invalid_api_key' } }),
    });
    expect(auth.result).toMatchObject({ reached: false, category: 'auth' });
    expect(auth.calls).toBe(1);
    const quota = await probeWith('anthropic-messages', {
      status: 400,
      body: JSON.stringify({ type: 'error', error: { type: 'billing_error', message: 'x' } }),
    });
    expect(quota.result).toMatchObject({ reached: false, category: 'quota-exhausted' });
  });

  it('限流说明凭据已过认证，算连通', async () => {
    const limited = await probeWith('anthropic-messages', {
      status: 429,
      body: JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'x' } }),
    });
    expect(limited.result).toMatchObject({ reached: true, category: 'rate-limit' });
    expect(limited.calls).toBe(1);
  });
});
