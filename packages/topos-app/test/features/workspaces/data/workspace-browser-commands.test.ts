import { describe, expect, it, vi } from 'vitest';

import { createWorkspaceBrowserPort } from '@/features/workspaces/data/workspace-browser-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

describe('工作区文件分块预览', () => {
  it('按偏移量读完并拼接，保持文件版本一致', async () => {
    const call = vi.fn(async (_method: string, params: { offset?: number }) =>
      params.offset === 3
        ? {
            name: 'slides.pptx',
            mediaType: 'application/octet-stream',
            bytes: 'ZGVmZw==',
            revision: 'r1',
            nextOffset: null,
          }
        : {
            name: 'slides.pptx',
            mediaType: 'application/octet-stream',
            bytes: 'YWJj',
            revision: 'r1',
            nextOffset: 3,
          },
    );
    const result = await createWorkspaceBrowserPort({ call } as unknown as HostBridge).read(
      'w1',
      'slides.pptx',
    );
    expect(result.bytes).toBe('YWJjZGVmZw==');
    expect(call.mock.calls.map(([, params]) => params.offset)).toEqual([undefined, 3]);
  });

  it('文件版本在两块之间变化时拒绝混拼', async () => {
    const call = vi.fn(async (_method: string, params: { offset?: number }) =>
      params.offset === 3
        ? {
            name: 'slides.pptx',
            mediaType: 'application/octet-stream',
            bytes: 'ZGVmZw==',
            revision: 'r2',
            nextOffset: null,
          }
        : {
            name: 'slides.pptx',
            mediaType: 'application/octet-stream',
            bytes: 'YWJj',
            revision: 'r1',
            nextOffset: 3,
          },
    );
    await expect(
      createWorkspaceBrowserPort({ call } as unknown as HostBridge).read('w1', 'slides.pptx'),
    ).rejects.toThrow(/文件在读取时发生变化/u);
  });
  it('预览取消后停止读取剩余分块', async () => {
    const controller = new AbortController();
    const call = vi.fn(async () => {
      controller.abort();
      return {
        name: 'slides.pptx',
        mediaType: 'application/octet-stream',
        bytes: 'YWJj',
        revision: 'r1',
        nextOffset: 3,
      };
    });
    await expect(
      createWorkspaceBrowserPort({ call } as unknown as HostBridge).read(
        'w1',
        'slides.pptx',
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(call).toHaveBeenCalledTimes(1);
  });
});
