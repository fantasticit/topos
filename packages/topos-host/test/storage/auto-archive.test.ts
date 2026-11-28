import { mkdtemp, rm, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ToposHost } from '@/host';
import { clearSessionArchived, isSessionArchived } from '@/archived-sessions';
import { runAutoArchive } from '@/storage/auto-archive';
import { updateStoragePreferences, storageKey } from '@/storage/preferences';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { sessionProjectionContribution } from '@topos/plugin-node-api';
import { stopStorageService } from '@/storage/service';
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it('关停会等待手动检查结束，已请求关停的检查不再归档历史', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-archive-stop-'));
  roots.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  try {
    await host.createWorkspace('w');
    const workspace = await host.workspaceOf('w');
    const file = host.process.layout.session(host.userId, 'w', 's').eventsSegment(0);
    await host.process.docs.write(
      file,
      `${JSON.stringify({ seq: 1, value: { type: 'user.message', text: '闲置任务', at: 1 } })}\n`,
    );
    await utimes(file, new Date(1), new Date(1));
    await updateStoragePreferences(host.process, host.userId, 0, {
      archive: { enabled: true, days: 7 },
    });
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = host.process.docs.read.bind(host.process.docs);
    let first = true;
    vi.spyOn(host.process.docs, 'read').mockImplementation(async (key) => {
      if (first && key === storageKey(host.userId, 'preferences.json')) {
        first = false;
        entered();
        await barrier;
      }
      return read(key);
    });
    const checking = runAutoArchive(host);
    await started;
    const stopping = stopStorageService(host.process);
    release();
    await Promise.all([checking, stopping]);
    expect(await isSessionArchived(workspace, 's')).toBe(false);
  } finally {
    vi.restoreAllMocks();
    await host.dispose();
  }
});
it('默认不归档，启用后处理真正闲置任务，用户恢复后重新计算闲置期', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-auto-archive-'));
  roots.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  try {
    await host.createWorkspace('w');
    const workspace = await host.workspaceOf('w');
    const file = host.process.layout.session(host.userId, 'w', 's').eventsSegment(0);
    await host.process.docs.write(
      file,
      `${JSON.stringify({ seq: 1, value: { type: 'user.message', text: '闲置任务', at: 1 } })}\n`,
    );
    await utimes(file, new Date(1), new Date(1));
    expect((await runAutoArchive(host)).archived).toBe(0);
    await updateStoragePreferences(host.process, host.userId, 0, {
      archive: { enabled: true, days: 7 },
    });
    expect((await runAutoArchive(host)).archived).toBe(1);
    expect(await isSessionArchived(workspace, 's')).toBe(true);
    await clearSessionArchived(workspace, 's');
    expect((await runAutoArchive(host)).archived).toBe(0);
    expect(await isSessionArchived(workspace, 's')).toBe(false);
  } finally {
    await host.dispose();
  }
});

it('持续身份会话跳过手动与自动归档，普通任务仍可归档', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-persistent-archive-'));
  roots.push(home);
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/identity', version: '1.0.0', generation: 1 },
    'session-projection',
    'persistent',
    sessionProjectionContribution({
      project: ({ session }) =>
        session.sessionId === 'persistent'
          ? { identity: { name: '持续对话' }, hidden: true, reusable: false }
          : undefined,
    }),
  );
  const host = new ToposHost({ home, homedir: home, env: {}, pluginContributions: registry });
  try {
    await host.createWorkspace('w');
    const workspace = await host.workspaceOf('w');
    await host.createSession('persistent', 'w');
    await expect(host.archiveSession('persistent')).rejects.toMatchObject({
      code: 'SESSION_PERSISTENT',
    });
    expect(host.sessions.get('persistent')).toBeDefined();
    expect(await isSessionArchived(workspace, 'persistent')).toBe(false);
    host.sessions.remove('persistent');
    // 移走内存会话后仍从展示声明判断，文件时间全部置旧以排除新近活动的保护。
    for (const id of ['persistent', 'ordinary']) {
      const file = host.process.layout.session(host.userId, 'w', id).eventsSegment(0);
      await host.process.docs.write(
        file,
        `${JSON.stringify({ seq: 1, value: { type: 'user.message', text: '闲置任务', at: 1 } })}\n`,
      );
      const dir = path.dirname(file);
      for (const key of await host.process.docs.list(dir)) {
        await utimes(path.join(home, key), new Date(1), new Date(1));
      }
    }
    await updateStoragePreferences(host.process, host.userId, 0, {
      archive: { enabled: true, days: 7 },
    });
    expect((await runAutoArchive(host)).archived).toBe(1);
    expect(await isSessionArchived(workspace, 'persistent')).toBe(false);
    expect(await isSessionArchived(workspace, 'ordinary')).toBe(true);
    await host.createSession('manual', 'w');
    await host.archiveSession('manual');
    expect(await isSessionArchived(workspace, 'manual')).toBe(true);
  } finally {
    await host.dispose();
  }
});
