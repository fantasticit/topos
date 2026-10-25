import { describe, expect, it, vi } from 'vitest';

import { performRequest } from '@/app/routing/plugin-surface-request.js';

type RequestArgs = Parameters<typeof performRequest>;
const bridge = { call: vi.fn(async () => undefined) } as unknown as RequestArgs[0];
const surface = { pluginId: '@fixture/owner', lifecycle: 'runtime' } as RequestArgs[1];
const channel = {} as RequestArgs[5];

function pick(platform: RequestArgs[3], input: Record<string, unknown> = {}) {
  return performRequest(
    bridge,
    surface,
    'session',
    platform,
    { capability: 'folder.pick', input },
    channel,
  );
}

describe('插件界面选择本地文件夹', () => {
  it('只调用宿主选择器并回传用户选中的绝对路径', async () => {
    const onPickFolder = vi.fn(async () => '/tmp/research');
    await expect(pick({ onPickFolder })).resolves.toEqual({ path: '/tmp/research' });
    expect(onPickFolder).toHaveBeenCalledOnce();
    expect(bridge.call).not.toHaveBeenCalled();
  });

  it('取消返回空值；未装配选择器或请求带多余参数时拒绝', async () => {
    await expect(pick({ onPickFolder: async () => undefined })).resolves.toEqual({ path: null });
    await expect(pick({})).rejects.toThrow('无法选择');
    await expect(pick({ onPickFolder: async () => '/tmp' }, { path: '/tmp' })).rejects.toThrow(
      '契约',
    );
  });

  it('选择器打开失败时把原因传回插件界面', async () => {
    await expect(
      pick({
        onPickFolder: async () => {
          throw new Error('系统选择器无法打开');
        },
      }),
    ).rejects.toThrow('系统选择器无法打开');
  });
});
