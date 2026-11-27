import { mkdtemp, rm, readFile, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { openSessionLog } from '@topos/core';
import { withManagementHost } from '@test/plugin-management-support.js';
import { dispatchControl } from '@/control.js';
import { updateStoragePreferences } from '@/storage/preferences.js';
it('默认导出目录被真实保存消费，未设置时要求选择，重复导出不覆盖', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'task-exports-'));
  try {
    await withManagementHost(async (host) => {
      await host.createWorkspace('w', '工作区');
      await host.createSession('s', 'w');
      const workspace = await host.workspaceOf('w');
      await openSessionLog({ store: workspace.events, sessionId: 's' }).append([
        { type: 'user.message', text: '真实历史' },
      ]);
      const call = () =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'task.export.save-default',
          params: { workspaceId: 'w', sessionId: 's' },
        });
      expect(await call()).toHaveProperty('result.state', 'destination-required');
      await updateStoragePreferences(host.process, host.userId, 0, {
        directories: { exports: directory },
      });
      const first = await call(),
        second = await call();
      if (!('result' in first) || !('result' in second)) {
        throw new Error('未导出');
      }
      const a = first.result as { path: string },
        b = second.result as { path: string };
      expect(a.path).not.toBe(b.path);
      expect(path.dirname(a.path)).toBe(await realpath(directory));
      expect(JSON.parse(await readFile(a.path, 'utf8')).tasks[0].messages[0].text).toBe('真实历史');
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
