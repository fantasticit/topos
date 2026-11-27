import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ToposHost } from '@/host';
import { dispatchControl } from '@/control';
import { updateStoragePreferences } from '@/storage/preferences';
import { validateStorageDirectory } from '@/storage/directories';
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it('真实新建 RPC 消费目录偏好，显式工作区和旧文件不重定位', async () => {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'topos-directories-')));
  roots.push(base);
  const dialogue = path.join(base, 'dialogue');
  const projects = path.join(base, 'projects');
  await mkdir(dialogue);
  await mkdir(projects);
  const host = new ToposHost({ home: path.join(base, 'data'), homedir: base, env: {} });
  try {
    await host.createWorkspace('existing', '现有工作区', path.join(base, 'existing'));
    const oldRoot = (await host.workspaceOf('existing')).scope.root;
    host.selectWorkspace('existing');
    await updateStoragePreferences(host.process, host.userId, 0, {
      directories: { dialogue, projects },
    });
    const explicit = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'session.create',
      params: { sessionId: 'explicit', workspaceId: 'existing' },
    });
    expect('error' in explicit).toBe(false);
    expect((await host.workspaceOf('existing')).scope.root).toBe(oldRoot);
    const created = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 2,
      method: 'session.create',
      params: { sessionId: 'independent' },
    });
    expect('error' in created).toBe(false);
    const session = ('result' in created ? created.result : null) as { workspaceId: string };
    expect((await host.workspaceOf(session.workspaceId)).scope.root).toBe(
      path.join(dialogue, 'independent'),
    );
    await host.createWorkspace('new-project');
    expect((await host.workspaceOf('new-project')).scope.root).toBe(
      path.join(projects, 'new-project'),
    );
    await expect(validateStorageDirectory(host.process, host.process.home)).rejects.toMatchObject({
      code: 'STORAGE_DIRECTORY',
    });
    await expect(validateStorageDirectory(host.process, 'relative')).rejects.toMatchObject({
      code: 'STORAGE_DIRECTORY',
    });
  } finally {
    await host.dispose();
  }
});
