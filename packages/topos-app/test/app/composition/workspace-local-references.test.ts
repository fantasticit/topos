import { describe, expect, it, vi } from 'vitest';

import { createWorkspaceLocalReferences } from '@/app/composition/workspace-local-references.js';
import { RpcError } from '@/platform/host/rpc-client.js';

function hostRejects(code: string) {
  return new RpcError(-32000, '宿主消息', { code });
}

function setup(locate: (workspaceId: string, absolute: string) => Promise<string>) {
  const openFile = vi.fn();
  const notify = vi.fn();
  const locateSpy = vi.fn(locate);
  const resolver = createWorkspaceLocalReferences({
    workspaceId: 'w1',
    locate: locateSpy,
    openFile,
    notify,
  });
  return { resolver, openFile, notify, locate: locateSpy };
}

describe('会话视图注入的本地引用解析器', () => {
  it('渲染时：工作区相对与绝对路径画成文件链接，词法越界画成降级档', () => {
    const { resolver } = setup(async () => '');
    expect(resolver.resolve('./out/a.png')).toEqual({ kind: 'file', path: 'out/a.png' });
    expect(resolver.resolve('/Users/x/ws/a.png')).toEqual({
      kind: 'file',
      path: '/Users/x/ws/a.png',
    });
    expect(resolver.resolve('../a.png').kind).toBe('unavailable');
  });

  it('相对路径直接在右栏打开，不经宿主换算', async () => {
    const { resolver, openFile, locate } = setup(async () => '');
    await expect(resolver.open('./out/a.png#L3')).resolves.toEqual({
      kind: 'file',
      path: 'out/a.png',
    });
    expect(openFile).toHaveBeenCalledWith('out/a.png');
    expect(locate).not.toHaveBeenCalled();
  });

  it('绝对路径先请宿主换算，再按换算出的相对路径打开', async () => {
    const { resolver, openFile, locate } = setup(async () => 'out/a.png');
    await expect(resolver.open('/Users/x/ws/out/a.png#L3')).resolves.toEqual({
      kind: 'file',
      path: 'out/a.png',
    });
    expect(locate).toHaveBeenCalledWith('w1', '/Users/x/ws/out/a.png');
    expect(openFile).toHaveBeenCalledWith('out/a.png');
  });

  it('宿主判越界或经符号链接：不打开，回降级档并给出说明', async () => {
    for (const code of ['WORKSPACE_BROWSER_OUTSIDE', 'WORKSPACE_BROWSER_LINK']) {
      const { resolver, openFile, notify } = setup(async () => {
        throw hostRejects(code);
      });
      const verdict = await resolver.open('/etc/hosts');
      expect(verdict.kind).toBe('unavailable');
      expect(openFile).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledTimes(1);
    }
  });

  it('其余失败（连接断开等）只提示，不把链接判死', async () => {
    const { resolver, openFile, notify } = setup(async () => {
      throw new Error('与后台服务的连接已断开');
    });
    expect((await resolver.open('/Users/x/ws/a.png')).kind).toBe('file');
    expect(openFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('越界路径即便被点到也不打开', async () => {
    const { resolver, openFile, locate } = setup(async () => 'x');
    expect((await resolver.open('../a.png')).kind).toBe('unavailable');
    expect(openFile).not.toHaveBeenCalled();
    expect(locate).not.toHaveBeenCalled();
  });
});
