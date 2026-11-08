import { describe, expect, it, vi } from 'vitest';

import {
  createWorkspaceBrowserPort,
  locateWorkspaceFile,
} from '@/features/workspaces/data/workspace-browser-commands.js';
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

it('卡片缩略图只读取首块，过大的图片交回文件卡降级', async () => {
  const call = vi.fn(async () => ({
    name: 'large.png',
    mediaType: 'image/png',
    bytes: 'YWJj',
    revision: '1',
    nextOffset: 3,
  }));
  const browser = createWorkspaceBrowserPort({ call } as unknown as HostBridge);
  await expect(
    browser.read('w1', 'uploads/large.png', undefined, { singleChunk: true }),
  ).rejects.toBeInstanceOf(RangeError);
  expect(call).toHaveBeenCalledTimes(1);
});

it('工作区媒体凭据使用宿主公开来源组装，不把控制面凭据放进地址', async () => {
  const call = vi.fn(async () => ({
    name: 'recording.mp3',
    mediaType: 'audio/mpeg',
    bytes: '',
    mediaPreviewToken: 'one/two',
    revision: '1',
  }));
  const browser = createWorkspaceBrowserPort({
    call,
    previewOrigin: 'http://127.0.0.1:4321',
  } as unknown as HostBridge);
  const payload = await browser.read('w1', 'recording.mp3');
  expect(payload.mediaPreviewUrl).toBe('http://127.0.0.1:4321/media-preview/one%2Ftwo');
  expect(call).toHaveBeenCalledWith('workspace.browser.read', {
    workspaceId: 'w1',
    path: 'recording.mp3',
  });
  await browser.release?.('one/two');
  expect(call).toHaveBeenCalledWith('workspace.browser.release', { token: 'one/two' });
});

it('媒体读取晚于取消返回时撤销凭据', async () => {
  const controller = new AbortController();
  const call = vi.fn(async (method: string) => {
    if (method === 'workspace.browser.read') {
      controller.abort();
      return {
        name: 'recording.mp3',
        mediaType: 'audio/mpeg',
        bytes: '',
        mediaPreviewToken: 'late-token',
        revision: '1',
      };
    }
    return undefined;
  });
  await expect(
    createWorkspaceBrowserPort({
      call,
      previewOrigin: 'http://127.0.0.1:4321',
    } as unknown as HostBridge).read('w1', 'recording.mp3', controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(call).toHaveBeenCalledWith('workspace.browser.release', { token: 'late-token' });
});

describe('绝对路径换算', () => {
  it('把绝对路径交给宿主，取回工作区相对路径', async () => {
    const call = vi.fn(async () => ({ path: 'out/a.png' }));
    await expect(
      locateWorkspaceFile({ call } as unknown as HostBridge, 'w1', '/Users/x/ws/out/a.png'),
    ).resolves.toBe('out/a.png');
    expect(call).toHaveBeenCalledWith('workspace.browser.locate', {
      workspaceId: 'w1',
      path: '/Users/x/ws/out/a.png',
    });
  });
});
