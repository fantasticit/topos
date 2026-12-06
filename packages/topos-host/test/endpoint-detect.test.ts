/**
 * 自定义地址识别：只对根地址发有限次只读 GET，识别到就给建议地址与线上形状。
 * 判据落在「给出的建议能不能直接用」上：地址、形状错了，采纳后照样连不上。
 */
import { describe, expect, it } from 'vitest';

import { detectEndpoint } from '@/endpoint-detect.js';

type Routes = Record<string, unknown>;

function fakeFetch(routes: Routes) {
  const calls: { url: string; method: string }[] = [];
  const doFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET' });
    const path = new URL(url).pathname;
    if (!(path in routes)) {
      return new Response('not found', { status: 404 });
    }
    const body = routes[path];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { doFetch, calls };
}

const at = (baseUrl: string) => ({ baseUrl });

describe('自定义地址识别服务类型', () => {
  it('Ollama：/api/tags 有模型列表 → 建议 /v1 的 OpenAI 兼容地址', async () => {
    const { doFetch } = fakeFetch({ '/api/tags': { models: [] } });
    await expect(detectEndpoint(at('http://127.0.0.1:11434/x'), doFetch)).resolves.toEqual({
      label: 'Ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      protocol: 'openai-compatible',
    });
  });

  it('LM Studio：/api/v0/models 可读', async () => {
    const { doFetch } = fakeFetch({ '/api/v0/models': { data: [] } });
    await expect(detectEndpoint(at('http://127.0.0.1:1234'), doFetch)).resolves.toMatchObject({
      label: 'LM Studio',
      baseUrl: 'http://127.0.0.1:1234/v1',
    });
  });

  it('vLLM 与 LiteLLM 按目录归属与健康接口区分', async () => {
    const vllm = fakeFetch({ '/v1/models': { data: [{ id: 'm', owned_by: 'vllm' }] } });
    await expect(detectEndpoint(at('http://127.0.0.1:8000'), vllm.doFetch)).resolves.toMatchObject({
      label: 'vLLM',
    });
    const lite = fakeFetch({
      '/v1/models': { data: [{ id: 'm', owned_by: 'openai' }] },
      '/health/liveliness': "I'm alive!",
    });
    await expect(detectEndpoint(at('http://127.0.0.1:4000'), lite.doFetch)).resolves.toMatchObject({
      label: 'LiteLLM',
    });
  });

  it('Anthropic 形状的目录 → 建议根地址并改用 Messages 形状', async () => {
    const { doFetch } = fakeFetch({
      '/v1/models': { data: [{ type: 'model', id: 'm', display_name: 'M' }] },
    });
    await expect(detectEndpoint(at('http://127.0.0.1:9/api'), doFetch)).resolves.toEqual({
      label: 'Anthropic Messages',
      baseUrl: 'http://127.0.0.1:9',
      protocol: 'anthropic-messages',
    });
  });

  it('什么都认不出返回空对象；全程只发 GET 且不超过 5 次', async () => {
    const { doFetch, calls } = fakeFetch({});
    await expect(detectEndpoint(at('http://127.0.0.1:8080/api'), doFetch)).resolves.toEqual({});
    expect(calls.length).toBeLessThanOrEqual(5);
    expect(calls.every((one) => one.method === 'GET')).toBe(true);
  });
});
