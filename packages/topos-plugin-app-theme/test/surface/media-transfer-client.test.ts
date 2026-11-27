import { webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { transferMedia } from '@/surface/media-transfer-client.js';
vi.mock('@/surface/media-file.js', () => ({
  fileBase64: async (blob: Blob) => Buffer.from(await blob.arrayBuffer()).toString('base64'),
}));
afterEach(() => vi.unstubAllGlobals());
const file = () => Object.assign(new Blob(['abcde']), { name: '背景.mp4' }) as File;
it('逐块发送并绑定总摘要和封面，最后才发布媒体', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const callControl = vi.fn(async (method: string) =>
    method.endsWith('begin') ? { id: 'transfer', chunkBytes: 2 } : {},
  );
  const progress = vi.fn();
  await transferMedia({
    client: { callControl },
    file: file(),
    signal: new AbortController().signal,
    posterId: 'poster',
    progress,
  });
  expect(callControl.mock.calls.map(([method]) => method)).toEqual([
    'theme.media.transfer.begin',
    'theme.media.transfer.append',
    'theme.media.transfer.append',
    'theme.media.transfer.append',
    'theme.media.transfer.finish',
  ]);
  expect(callControl).toHaveBeenNthCalledWith(2, 'theme.media.transfer.append', {
    id: 'transfer',
    index: 0,
    base64: 'YWI=',
  });
  expect(callControl).toHaveBeenLastCalledWith('theme.media.transfer.finish', {
    id: 'transfer',
    displayName: '背景.mp4',
    posterId: 'poster',
  });
  expect(progress.mock.calls).toEqual([[2], [4], [5]]);
});
it('取消在途分块后清理临时传输，不发布媒体', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const controller = new AbortController();
  const callControl = vi.fn(async (method: string) => {
    if (method.endsWith('begin')) {
      return { id: 'transfer', chunkBytes: 2 };
    }
    if (method.endsWith('append')) {
      controller.abort();
    }
    return {};
  });
  await expect(
    transferMedia({
      client: { callControl },
      file: file(),
      signal: controller.signal,
      posterId: 'poster',
      progress: vi.fn(),
    }),
  ).rejects.toThrow();
  expect(callControl).toHaveBeenLastCalledWith('theme.media.transfer.cancel', { id: 'transfer' });
  expect(callControl.mock.calls.some(([method]) => method.endsWith('finish'))).toBe(false);
});
