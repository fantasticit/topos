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

  it('宿主判越界、经符号链接、无权限、无法读取或工作区文件夹缺失：不打开，回降级档并给出说明', async () => {
    for (const code of [
      'WORKSPACE_BROWSER_OUTSIDE',
      'WORKSPACE_BROWSER_LINK',
      'WORKSPACE_BROWSER_DENIED',
      'WORKSPACE_BROWSER_UNREADABLE',
      'WORKSPACE_ROOT_MISSING',
    ]) {
      const { resolver, openFile, notify } = setup(async () => {
        throw hostRejects(code);
      });
      const verdict = await resolver.open('/etc/hosts');
      expect(verdict.kind, code).toBe('unavailable');
      expect(openFile).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledTimes(1);
      // 说明由界面按错误码给出，不是宿主那一侧的原文。
      expect(notify.mock.calls[0]?.[0]).not.toContain('宿主消息');
    }
  });

  it('其余失败（连接断开等）只提示，不把链接判死，也不显示系统原文', async () => {
    const raw = "ELOOP: too many symbolic links encountered, realpath '/Users/x/ws/loop'";
    for (const cause of [new Error('与后台服务的连接已断开'), new RpcError(-32000, raw)]) {
      const { resolver, openFile, notify } = setup(async () => {
        throw cause;
      });
      expect((await resolver.open('/Users/x/ws/a.png')).kind).toBe('file');
      expect(openFile).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0]?.[0]).not.toContain('/Users/x/ws');
    }
  });

  it('越界路径即便被点到也不打开', async () => {
    const { resolver, openFile, locate } = setup(async () => 'x');
    expect((await resolver.open('../a.png')).kind).toBe('unavailable');
    expect(openFile).not.toHaveBeenCalled();
    expect(locate).not.toHaveBeenCalled();
  });
});
