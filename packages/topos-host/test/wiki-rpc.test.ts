import { mkdir, writeFile, symlink, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readWikiSnapshot } from '@topos/plugin-wiki/control';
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

it('删除 RPC 绑定明确工作区，未确认不改文件，删除后快照更新', async () => {
  await withHost(async (host) => {
    await openWorkspace(host, 'one');
    await openWorkspace(host, 'two');
    for (const id of ['one', 'two']) {
      const workspace = await host.workspaceOf(id);
      await mkdir(path.join(workspace.scope.root, 'wiki'), { recursive: true });
      await writeFile(path.join(workspace.scope.root, 'wiki/source.txt'), id);
    }
    const call = (confirmed: boolean) =>
      dispatchControl(host, {
        jsonrpc: '2.0',
        id: 7,
        method: 'wiki.delete',
        params: { workspaceId: 'one', path: 'source.txt', confirmed },
      });
    expect(await call(false)).toHaveProperty('error');
    expect(JSON.parse(JSON.stringify(await call(true)))).toHaveProperty('result.deleted', true);
    expect((await readWikiSnapshot((await host.workspaceOf('one')).scope.root)).pages).toEqual([]);
    expect(
      await readFile(
        path.join((await host.workspaceOf('two')).scope.root, 'wiki/source.txt'),
        'utf8',
      ),
    ).toBe('two');
  });
});

it('改名 RPC 回新的相对路径，快照随之更新，越界名称不落盘', async () => {
  await withHost(async (host) => {
    await openWorkspace(host, 'one');
    const workspace = await host.workspaceOf('one');
    await mkdir(path.join(workspace.scope.root, 'wiki/gen'), { recursive: true });
    await writeFile(path.join(workspace.scope.root, 'wiki/gen/alpha.md'), '# Alpha');
    const call = (name: string) =>
      dispatchControl(host, {
        jsonrpc: '2.0',
        id: 9,
        method: 'wiki.rename',
        params: { workspaceId: 'one', path: 'gen/alpha.md', name },
      });
    expect(await call('../escaped.md')).toHaveProperty('error');
    expect(JSON.parse(JSON.stringify(await call('beta.md')))).toHaveProperty(
      'result.path',
      'gen/beta.md',
    );
    expect((await readWikiSnapshot(workspace.scope.root)).pages).toMatchObject([
      { path: 'gen/beta.md' },
    ]);
  });
});
