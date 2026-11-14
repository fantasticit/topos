import { expect, it, vi } from 'vitest';
import { ListCache } from '@/surface/list-cache.js';

it('合并预取和切换请求，缓存各页，并在失效后丢弃尚未完成的请求', async () => {
  let now = 0;
  const cache = new ListCache<string>(() => now);
  const issue = vi.fn(async () => 'issue');
  let finish = (_value: string) => {};
  const pr = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const readPr = vi.fn(() => pr);
  const pending = cache.load('pulls:1', readPr);
  expect(cache.load('pulls:1', readPr)).toBe(pending);
  await cache.load('issues:2', issue);
  now = 59_999;
  expect(cache.get('issues:2')).toEqual({ data: 'issue', fresh: true });
  expect(cache.get('pulls:1')).toBeUndefined();
  now += 2;
  expect(cache.get('issues:2')).toEqual({ data: 'issue', fresh: false });
  await expect(
    cache.load('issues:2', async () => {
      throw new Error('网络断开');
    }),
  ).rejects.toThrow();
  expect(cache.get('issues:2')?.data).toBe('issue');
  cache.clear();
  finish('PR');
  await pending;
  expect(cache.get('pulls:1')).toBeUndefined();
});
