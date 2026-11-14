import { describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createSkillSurfaceService } from '@/surface/skill-surface-service.js';

function clientOf(replies: Readonly<Record<string, unknown>> = {}) {
  const call = vi.fn<
    (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>
  >(async (method) => replies[method]);
  const callControl = vi.fn<
    (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>
  >(async (method) => replies[method]);
  return {
    client: {
      call,
      callControl,
      subscribe: vi.fn(() => () => undefined),
      report: vi.fn(async () => undefined),
      onInstances: vi.fn(() => () => undefined),
      close: vi.fn(),
    } satisfies PluginSurfaceClient,
    call,
    callControl,
  };
}

describe('skill surface service', () => {
  it('通过平台文件夹选择器取绝对路径，取消时不改变选择', async () => {
    const fixture = clientOf({ 'folder.pick': { path: '/tmp/research' } });
    await expect(createSkillSurfaceService(fixture.client).pickDirectory()).resolves.toBe(
      '/tmp/research',
    );
    expect(fixture.call).toHaveBeenCalledWith('folder.pick', {});
    await expect(
      createSkillSurfaceService(clientOf({ 'folder.pick': { path: null } }).client).pickDirectory(),
    ).resolves.toBeUndefined();
  });

  it('选择器返回目录名或错误回话时拒绝安装来源', async () => {
    await expect(
      createSkillSurfaceService(
        clientOf({ 'folder.pick': { path: 'research' } }).client,
      ).pickDirectory(),
    ).rejects.toThrow('有效');
    await expect(
      createSkillSurfaceService(clientOf({ 'folder.pick': {} }).client).pickDirectory(),
    ).rejects.toThrow('有效');
  });
  it('从本机文件夹安装时把绝对路径和覆盖选择交给控制面', async () => {
    const fixture = clientOf({ 'skill.install-dir': { installed: ['research'] } });
    await expect(
      createSkillSurfaceService(fixture.client).installDirectory('/tmp/research', true),
    ).resolves.toEqual(['research']);
    expect(fixture.callControl).toHaveBeenCalledWith('skill.install-dir', {
      source: '/tmp/research',
      force: true,
    });
  });

  it('目录路径不是绝对路径时不调用安装控制面', async () => {
    const fixture = clientOf();
    await expect(
      createSkillSurfaceService(fixture.client).installDirectory('relative/skill', false),
    ).rejects.toThrow();
    expect(fixture.callControl).not.toHaveBeenCalled();
  });

  it('所有技能管理调用都显式携带工作区', async () => {
    const fixture = clientOf({
      'skill.list': [{ name: 'research' }],
      'skill.read': { name: 'research', body: '# Research' },
      'skill.write': { name: 'research' },
      'skill.remove': { name: 'research', removed: true },
    });
    const service = createSkillSurfaceService(fixture.client);

    await expect(service.list('ws-1')).resolves.toEqual([{ name: 'research' }]);
    await expect(service.read('ws-1', 'research')).resolves.toBe('# Research');
    await service.write('ws-1', 'research', '# Updated');
    await service.remove('ws-1', 'research');

    expect(fixture.callControl.mock.calls).toEqual([
      ['skill.list', { workspaceId: 'ws-1' }],
      ['skill.read', { workspaceId: 'ws-1', name: 'research' }],
      ['skill.write', { workspaceId: 'ws-1', name: 'research', body: '# Updated' }],
      ['skill.remove', { workspaceId: 'ws-1', name: 'research' }],
    ]);
  });

  it('启用状态的读写同样显式携带工作区，状态回话容错为数组与布尔', async () => {
    const fixture = clientOf({
      'skill.set-enabled': { name: 'research', enabled: false },
      'skill.state': { disabled: ['research', 3], error: true },
    });
    const service = createSkillSurfaceService(fixture.client);

    await service.setEnabled('ws-1', 'research', false);
    await expect(service.state('ws-1')).resolves.toEqual({ disabled: ['research'], error: true });

    expect(fixture.callControl.mock.calls[0]).toEqual([
      'skill.set-enabled',
      { workspaceId: 'ws-1', name: 'research', enabled: false },
    ]);
    const empty = createSkillSurfaceService(clientOf({}).client);
    await expect(empty.state('ws-1')).resolves.toEqual({ disabled: [], error: false });
  });

  it('通过通用新对话能力预置规范化技能引用', async () => {
    const fixture = clientOf();
    await createSkillSurfaceService(fixture.client).use('research');
    expect(fixture.call).toHaveBeenCalledWith('conversation.create', {
      prompt: '@skill{research}',
    });
  });

  it('上传压缩包内容并验证安装回话形状', async () => {
    const fixture = clientOf({
      'skill.archive-upload.begin': { uploadId: 'upload-1' },
      'skill.archive-upload.finish': { installed: ['research'] },
    });
    const file = {
      name: 'research.zip',
      size: 3,
      slice: () => ({ arrayBuffer: async () => Uint8Array.from([65, 66, 67]).buffer }),
    } as File;

    await expect(
      createSkillSurfaceService(fixture.client).installArchive(file, true),
    ).resolves.toEqual(['research']);
    expect(fixture.callControl).toHaveBeenCalledWith('skill.archive-upload.begin', {
      name: 'research.zip',
      size: 3,
      force: true,
    });
    expect(fixture.callControl).toHaveBeenCalledWith('skill.archive-upload.append', {
      uploadId: 'upload-1',
      index: 0,
      bytes: 'QUJD',
    });

    const malformed = clientOf({ 'skill.archive-upload.begin': { ok: true } });
    await expect(
      createSkillSurfaceService(malformed.client).installArchive(file, false),
    ).rejects.toThrow('未能开始接收压缩包');
  });

  it('上传大文件时按块发送并在失败时取消暂存', async () => {
    const fixture = clientOf({
      'skill.archive-upload.begin': { uploadId: 'upload-1' },
      'skill.archive-upload.finish': { installed: ['research'] },
    });
    const pieces: number[] = [];
    const file = {
      name: 'research.zip',
      size: 26 * 1024 * 1024,
      slice(start: number, end: number) {
        pieces.push(end - start);
        return { arrayBuffer: async () => Uint8Array.of(65).buffer };
      },
    } as File;

    await expect(
      createSkillSurfaceService(fixture.client).installArchive(file, false),
    ).resolves.toEqual(['research']);
    expect(pieces).toEqual([...Array.from({ length: 6 }, () => 4 * 1024 * 1024), 2 * 1024 * 1024]);
    expect(fixture.callControl.mock.calls.map(([method]) => method)).toEqual([
      'skill.archive-upload.begin',
      'skill.archive-upload.append',
      'skill.archive-upload.append',
      'skill.archive-upload.append',
      'skill.archive-upload.append',
      'skill.archive-upload.append',
      'skill.archive-upload.append',
      'skill.archive-upload.append',
      'skill.archive-upload.finish',
    ]);

    const failed = clientOf({ 'skill.archive-upload.begin': { uploadId: 'upload-2' } });
    failed.callControl.mockImplementation(async (method) => {
      if (method === 'skill.archive-upload.begin') {
        return { uploadId: 'upload-2' };
      }
      if (method === 'skill.archive-upload.append') {
        throw new Error('传输失败');
      }
      return {};
    });
    await expect(
      createSkillSurfaceService(failed.client).installArchive(file, false),
    ).rejects.toThrow('传输失败');
    expect(failed.callControl).toHaveBeenCalledWith('skill.archive-upload.abort', {
      uploadId: 'upload-2',
    });
  });

  it('取消传输会清理暂存，且不会进入安装', async () => {
    const fixture = clientOf();
    const controller = new AbortController();
    const reason = new DOMException('取消上传', 'AbortError');
    const onProgress = vi.fn();
    const onInstalling = vi.fn();
    const file = new File(['abc'], 'research.zip');
    fixture.callControl.mockImplementation(async (method) => {
      if (method === 'skill.archive-upload.begin') {
        return { uploadId: 'upload-1' };
      }
      if (method === 'skill.archive-upload.append') {
        controller.abort(reason);
        return { uploadedBytes: 3 };
      }
      return {};
    });

    const result = createSkillSurfaceService(fixture.client).installArchive(file, false, {
      signal: controller.signal,
      onProgress,
      onInstalling,
    });
    await expect(result).rejects.toBe(reason);
    expect(fixture.callControl.mock.calls.map(([method]) => method)).toEqual([
      'skill.archive-upload.begin',
      'skill.archive-upload.append',
      'skill.archive-upload.abort',
    ]);
    expect(onProgress).not.toHaveBeenCalled();
    expect(onInstalling).not.toHaveBeenCalled();
  });

  it('超出安装上限时不发起控制请求', async () => {
    const fixture = clientOf();
    const file = { name: 'huge.zip', size: 256 * 1024 * 1024 + 1 } as File;

    await expect(
      createSkillSurfaceService(fixture.client).installArchive(file, false),
    ).rejects.toThrow('256 MB');
    expect(fixture.callControl).not.toHaveBeenCalled();
  });
});
