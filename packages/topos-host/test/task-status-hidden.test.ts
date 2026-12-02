import { expect, it } from 'vitest';
import { sessionProjectionContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { taskStatusSnapshot } from '@/task-status.js';
import { ToposHost } from '@/host.js';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

it('隐藏于普通列表的活动会话仍进入任务状态且不跨工作区串用', async () => {
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/presentation', version: '1.0.0', generation: 1 },
    'session-projection',
    'main',
    sessionProjectionContribution({ project: () => ({ hidden: true, reusable: false }) }),
  );
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-r28-status-'));
  const host = new ToposHost({
    home,
    homedir: path.join(home, 'home'),
    pluginContributions: registry,
  });
  try {
    await host.createWorkspace('w1', '工作区');
    await host.createSession('hidden-active', 'w1');
    host.sessions.get('hidden-active')!.phase = 'running';
    expect(await host.listSessions('w1')).toEqual([]);
    const snapshot = await taskStatusSnapshot(host);
    expect(snapshot.items).toContainEqual(
      expect.objectContaining({
        sessionId: 'hidden-active',
        workspaceId: 'w1',
        state: 'running',
      }),
    );
    expect(snapshot.items).toHaveLength(1);
  } finally {
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
