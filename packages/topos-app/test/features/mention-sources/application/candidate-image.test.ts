import { describe, expect, it, vi } from 'vitest';

import {
  cachedCandidateImage,
  invalidateCandidateImage,
  loadCandidateImage,
} from '@/features/mention-sources/application/candidate-image.js';

describe('候选图片按需读取', () => {
  it('同一作用域同时读取至多四张图片', async () => {
    const releases: Array<(value: unknown) => void> = [];
    const call = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          releases.push(resolve);
        }),
    );
    const cache = new Map();
    const pending = Array.from({ length: 5 }, (_, index) =>
      loadCandidateImage(
        { call },
        { owner: '@fixture/a', read: 'item.image', params: { id: String(index) }, revision: 'r1' },
        cache,
      ),
    );
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(4));
    releases[0]?.({ mediaType: 'image/svg+xml', bytes: 'PHN2Zy8+' });
    await pending[0];
    expect(call).toHaveBeenCalledTimes(5);
    for (const release of releases.slice(1)) {
      release({ mediaType: 'image/svg+xml', bytes: 'PHN2Zy8+' });
    }
    await Promise.all(pending);
  });

  it('同一作用域只保留最近十六张成功图片', async () => {
    const call = vi.fn(async () => ({ mediaType: 'image/svg+xml', bytes: 'PHN2Zy8+' }));
    const cache = new Map();
    const refs = Array.from({ length: 17 }, (_, index) => ({
      owner: '@fixture/a',
      read: 'item.image',
      params: { id: String(index) },
      revision: 'r1',
    }));
    for (const ref of refs) {
      await loadCandidateImage({ call }, ref, cache);
    }
    expect(cache.size).toBe(16);
    expect(cachedCandidateImage(refs[0]!, cache)).toBeUndefined();
    expect(cachedCandidateImage(refs[16]!, cache)).toBeDefined();
    invalidateCandidateImage(refs[16]!, cache);
    expect(cachedCandidateImage(refs[16]!, cache)).toBeUndefined();
    cachedCandidateImage(refs[1]!, cache);
    await loadCandidateImage({ call }, { ...refs[16]!, revision: 'r2' }, cache);
    await loadCandidateImage({ call }, { ...refs[16]!, revision: 'r3' }, cache);
    expect(cachedCandidateImage(refs[1]!, cache)).toBeDefined();
    expect(cachedCandidateImage(refs[2]!, cache)).toBeUndefined();
  });

  it('并发乱序完成时保留最后完成的图片', async () => {
    let releaseFirst: ((value: unknown) => void) | undefined;
    const first = new Promise<unknown>((resolve) => {
      releaseFirst = resolve;
    });
    const call = vi.fn((_method: string, params?: Record<string, unknown>) =>
      (params?.['params'] as { id: string }).id === '0'
        ? first
        : Promise.resolve({ mediaType: 'image/svg+xml', bytes: 'PHN2Zy8+' }),
    );
    const cache = new Map();
    const refs = Array.from({ length: 17 }, (_, index) => ({
      owner: '@fixture/a',
      read: 'item.image',
      params: { id: String(index) },
      revision: 'r1',
    }));
    const pending = refs.map((ref) => loadCandidateImage({ call }, ref, cache));
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(17));
    releaseFirst?.({ mediaType: 'image/svg+xml', bytes: 'PHN2Zy8+' });
    await Promise.all(pending);
    expect(cachedCandidateImage(refs[0]!, cache)).toBeDefined();
    expect(cache.size).toBe(16);
  });

  it('旧请求失败不删除已重新读取的同键图片', async () => {
    let rejectFirst: ((reason: Error) => void) | undefined;
    const first = new Promise<unknown>((_resolve, reject) => {
      rejectFirst = reject;
    });
    const call = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce({ mediaType: 'image/svg+xml', bytes: 'PHN2Zy8+' });
    const ref = { owner: '@fixture/a', read: 'item.image', params: { id: 'a' }, revision: 'r1' };
    const cache = new Map();
    const stale = loadCandidateImage({ call }, ref, cache);
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    invalidateCandidateImage(ref, cache);
    const fresh = loadCandidateImage({ call }, ref, cache);
    expect(await fresh).toBeDefined();
    rejectFirst?.(new Error('old request failed'));
    expect(await stale).toBeUndefined();
    expect(cachedCandidateImage(ref, cache)).toBe(await fresh);
  });

  it('按提供者、参数和修订合并请求并保留已取到的图片', async () => {
    const call = vi.fn(async () => ({ mediaType: 'image/svg+xml', bytes: 'PHN2Zy8+' }));
    const cache = new Map();
    const ref = {
      owner: '@fixture/a',
      read: 'item.image',
      params: { workspaceId: 'w1', id: 'a' },
      revision: 'r1',
    };
    const first = loadCandidateImage({ call }, ref, cache);
    const second = loadCandidateImage({ call }, ref, cache);
    expect(first).toBe(second);
    expect(await first).toBe('data:image/svg+xml;base64,PHN2Zy8+');
    expect(cachedCandidateImage(ref, cache)).toBe(await first);
    await loadCandidateImage({ call }, { ...ref, revision: 'r2' }, cache);
    await loadCandidateImage({ call }, { ...ref, params: { workspaceId: 'w2', id: 'a' } }, cache);
    expect(call).toHaveBeenCalledTimes(3);
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: '@fixture/a',
      method: 'item.image',
      params: ref.params,
    });
  });
  it('读取失败后允许重试，且不接受非图片响应', async () => {
    const ref = { owner: '@fixture/a', read: 'item.image', params: { id: 'a' }, revision: 'r1' };
    const failed = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ mediaType: 'image/svg+xml', bytes: 'PHN2Zy8+' });
    const cache = new Map();
    expect(await loadCandidateImage({ call: failed }, ref, cache)).toBeUndefined();
    expect(await loadCandidateImage({ call: failed }, ref, cache)).toBe(
      'data:image/svg+xml;base64,PHN2Zy8+',
    );
    expect(failed).toHaveBeenCalledTimes(2);
    expect(
      await loadCandidateImage(
        { call: vi.fn(async () => ({ mediaType: 'text/plain', bytes: 'YQ==' })) },
        ref,
        new Map(),
      ),
    ).toBeUndefined();
  });
});
