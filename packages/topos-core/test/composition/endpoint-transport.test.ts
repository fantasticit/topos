/**
 * 渠道协议 → 传输层：选错形状的后果是拿着一种端点去发另一种形状的请求，端点整体拒绝。
 * 判据落在「请求真的打到了哪条路径」上。
 */
import { describe, expect, it } from 'vitest';

import { createEndpointTransport } from '@/composition/endpoint-transport';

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
