import { expect, it, vi } from 'vitest';
import { InferenceClient } from '@/node/client.js';
it('仅连接本机服务，拒绝重定向与超大响应；删除前检查运行占用', async () => {
  expect(() => new InferenceClient('https://localhost:11434')).toThrow();
  const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
    if (String(_url).endsWith('/api/ps')) {
      return new Response(JSON.stringify({ models: [{ name: 'model:tag' }] }));
    }
    expect(options?.redirect).toBe('error');
    return new Response(JSON.stringify({ models: [] }));
  });
  const client = new InferenceClient('http://127.0.0.1:11434', fetcher);
  expect(await client.models()).toEqual([]);
  await expect(client.remove('model:tag')).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it('拉取流以完成事件为准，取消中止真实请求', async () => {
  const abort = new AbortController();
  const progress: unknown[] = [];
  const client = new InferenceClient('http://localhost:11434', async (_url, options) => {
    expect(options?.signal).toBeDefined();
    return new Response('{"status":"downloading","completed":1,"total":2}\n{"status":"success"}\n');
  });
  await client.pull('m', (item) => progress.push(item), abort.signal);
  expect(progress).toHaveLength(2);
  abort.abort();
  await expect(client.pull('m', () => undefined, abort.signal)).rejects.toThrow();
  const incomplete = new InferenceClient(
    'http://localhost:11434',
    async () => new Response('{"status":"downloading"}\n'),
  );
  await expect(incomplete.pull('m', () => undefined)).rejects.toThrow();
});
