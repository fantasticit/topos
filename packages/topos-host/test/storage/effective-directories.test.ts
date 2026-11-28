import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { ToposHost } from '@/host';
import { dispatchControl } from '@/control';
import { updateStoragePreferences } from '@/storage/preferences';

it('目录 RPC 返回实际新建位置，导出仍要求用户选择目标', async () => {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'topos-effective-')));
  const host = new ToposHost({ home: path.join(base, 'data'), homedir: base, env: {} });
  try {
    await host.createWorkspace('existing');
    const workspace = await host.workspaceOf('existing');
    host.selectWorkspace('existing');
    const response = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'storage.directories.read',
      params: {},
    });
    expect(response).toMatchObject({
      result: {
        dialogue: { path: workspace.scope.root, source: 'workspace' },
        projects: { path: path.join(base, 'topos'), source: 'default' },
        exports: { source: 'selection' },
      },
    });
    const exported = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 2,
      method: 'task.export.save-default',
      params: { workspaceId: 'existing', sessionId: 'missing' },
    });
    expect(exported).toMatchObject({ result: { state: 'destination-required' } });
    await updateStoragePreferences(host.process, host.userId, 0, {
      directories: { dialogue: workspace.scope.root, projects: base, exports: base },
    });
    const configured = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 3,
      method: 'storage.directories.read',
      params: {},
    });
    expect(configured).toMatchObject({
      result: {
        dialogue: { path: workspace.scope.root, source: 'custom' },
        projects: { path: base, source: 'custom' },
        exports: { path: base, source: 'custom' },
      },
    });
  } finally {
    await host.dispose();
    await rm(base, { recursive: true, force: true });
  }
});
