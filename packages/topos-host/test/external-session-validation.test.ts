import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { ToposHost } from '@/host.js';
import { readLock } from '@/session-lock.js';

it('引擎或目录无效时，不留下会话或会话锁', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-validation-'));
  const host = new ToposHost({ home, homedir: home });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await expect(
      host.createSession('invalid', 'workspace', { agent: 'missing', project: home }),
    ).rejects.toThrow();
    expect(host.sessions.get('invalid')).toBeUndefined();
    expect(await readLock(host.process.docs, 'invalid')).toBeNull();
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
