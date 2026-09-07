import { mkdir, writeFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { dispatchControl } from '@/control';
import { writeDisabledCapabilities } from '@/capability-state';
import { openWorkspace, withHost } from '@/../test/support';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=',
  'base64',
);
it('知识库图片通过真实 RPC 按工作区读取，拒绝越界、符号链接、非图片和超限内容', async () => {
  await withHost(async (host) => {
    await openWorkspace(host, 'one');
    await openWorkspace(host, 'two');
    const root = (await host.workspaceOf('one')).scope.root;
    const raw = path.join(root, 'wiki/raw');
    await mkdir(raw, { recursive: true });
    await writeFile(path.join(raw, 'image.png'), png);
    await writeFile(path.join(root, 'outside.png'), png);
    await writeFile(path.join(raw, 'note.md'), '# 内容');
    await writeFile(path.join(raw, 'large.png'), Buffer.alloc(8 * 1024 * 1024 + 1));
    await symlink(path.join(raw, 'image.png'), path.join(raw, 'linked.png'));
    await symlink(raw, path.join(raw, 'linked'));
    const call = (file: string, workspaceId = 'one') =>
      dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'wiki.image',
        params: { workspaceId, path: file },
      });
    expect(await call('raw/image.png')).toHaveProperty(
      'result',
      `data:image/png;base64,${png.toString('base64')}`,
    );
    for (const file of [
      '../outside.png',
      'raw/../raw/image.png',
      path.join(raw, 'image.png'),
      '/image.png',
      'raw/../image.png',
      'raw\\image.png',
      'raw/linked.png',
      'raw/linked/image.png',
      'raw/note.md',
      'raw/large.png',
      'raw/missing.png',
      'raw',
    ]) {
      expect(await call(file)).toHaveProperty('error');
    }
    expect(await call('raw/image.png', 'two')).toHaveProperty('error');
    await writeDisabledCapabilities(host.process.docs, new Set(['wiki']));
    expect(await call('raw/image.png')).toHaveProperty('error');
  });
});
