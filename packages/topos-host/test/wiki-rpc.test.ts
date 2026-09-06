import { mkdir, writeFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readWikiSnapshot } from '@/wiki-rpc';
import { dispatchControl } from '@/control';
import { writeDisabledCapabilities } from '@/capability-state';
import { openWorkspace, withHost } from './support';

describe('知识库读取控制面', () => {
  it('注册真实 RPC、区分未初始化，并按请求工作区隔离', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'one');
      await openWorkspace(host, 'two');
      const first = await host.workspaceOf('one');
      const directory = path.join(first.scope.root, 'wiki/gen');
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, 'alpha.md'), '# Alpha\n[[beta]]');
      const request = (workspaceId: string) =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'wiki.snapshot',
          params: { workspaceId },
        });
      const reply = await request('one');
      expect('result' in reply ? reply.result : null).toMatchObject({
        initialized: true,
        pages: [{ path: 'gen/alpha.md' }],
        links: [{ to: null }],
      });
      const empty = await request('two');
      expect('result' in empty ? empty.result : null).toMatchObject({
        initialized: false,
        pages: [],
      });
      await writeDisabledCapabilities(host.process.docs, new Set(['wiki']));
      expect(await request('one')).toHaveProperty('error');
    });
  });
  it('拒绝符号链接，不把工作区外文件当作知识库内容', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await mkdir(path.join(workspace.scope.root, 'wiki'), { recursive: true });
      await symlink(workspace.scope.root, path.join(workspace.scope.root, 'wiki/outside'));
      await expect(readWikiSnapshot(workspace.scope.root)).rejects.toHaveProperty(
        'code',
        'WIKI_SYMLINK',
      );
    });
  });
  it('超过文本上限明确失败，二进制来源只返回元数据', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const directory = path.join(workspace.scope.root, 'wiki/raw');
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, 'image.png'), new Uint8Array([0, 1, 2]));
      const snapshot = await readWikiSnapshot(workspace.scope.root);
      expect(snapshot.pages[0]).toMatchObject({
        path: 'raw/image.png',
        text: null,
        kind: 'source',
      });
      await writeFile(path.join(directory, 'large.md'), 'x'.repeat(8 * 1024 * 1024 + 1));
      await expect(readWikiSnapshot(workspace.scope.root)).rejects.toHaveProperty(
        'code',
        'WIKI_READ_LIMIT',
      );
    });
  });
});
