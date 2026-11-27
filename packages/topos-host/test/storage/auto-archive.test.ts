import { mkdtemp, rm, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ToposHost } from '@/host';
import { clearSessionArchived, isSessionArchived } from '@/archived-sessions';
import { runAutoArchive } from '@/storage/auto-archive';
import { updateStoragePreferences, storageKey } from '@/storage/preferences';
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
