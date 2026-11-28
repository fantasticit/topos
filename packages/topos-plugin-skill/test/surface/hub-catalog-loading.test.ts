import { afterEach, expect, it, vi } from 'vitest';
import { loadHubGroups } from '@/surface/hub-catalog-client.js';
import type { LibraryCall } from '@/surface/library-client.js';
const sources = ['ready', 'blocked'].map((id) => ({
  id,
  name: id,
  kind: 'clawhub-compatible' as const,
  baseUrl: 'https://localhost',
  enabled: true,
}));
afterEach(() => vi.useRealTimers());
it('已完成来源立即可见，另一个来源超时后有明确失败结论', async () => {
  vi.useFakeTimers();
  const changed = vi.fn();
  const call = ((method: string, params: Record<string, unknown>) => {
    if (params.sourceId === 'blocked') {
      return new Promise(() => undefined);
    }
    return Promise.resolve(
      method.endsWith('categories') ? { categories: [] } : { items: [], next: null },
    );
  }) as LibraryCall;
  const done = loadHubGroups(call, sources, '', 'downloads', {}, changed);
  await vi.advanceTimersByTimeAsync(0);
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ source: sources[0], items: [] }));
  await vi.advanceTimersByTimeAsync(25_000);
  const groups = await done;
  expect(groups[1]?.error?.code).toBe('HUB_UNAVAILABLE');
  expect(changed).toHaveBeenCalledTimes(2);
});
