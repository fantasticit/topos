import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import * as imports from '@/task-import';
import * as core from '@topos/core';
import { ToposHost } from '@/host';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
it.each(['recovery', 'audit'])('宿主关闭等待启动存储任务 %s 完成才释放进程资源', async (kind) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-startup-disposal-'));
  const recovered = deferred();
  const createAudit = core.createSecurityAuditStore;
  const startup =
    kind === 'recovery'
      ? vi.spyOn(imports, 'recoverTaskImports').mockImplementation(async () => {
          await recovered.promise;
          return [];
        })
      : vi.spyOn(core, 'createSecurityAuditStore').mockImplementation((...args) => {
          const store = createAudit(...args);
          vi.spyOn(store, 'cleanupExpired').mockImplementationOnce(() => recovered.promise);
          return store;
        });
  const host = new ToposHost({
    home,
    homedir: home,
    userId: 'u1',
    env: {},
    deferPluginBackgroundServices: true,
  });
  try {
    let closed = false;
    const closing = host.dispose().then(() => {
      closed = true;
    });
    // 先等关闭流程中真正的存储服务停止点，而非按墙钟猜测进展。
    const result = await Promise.race([
      closing.then(() => 'closed'),
      host.security.audit.cleanupExpired().then(() => 'audit-ready'),
    ]);
    expect(result).toBe('audit-ready');
    expect(closed).toBe(false);
    recovered.resolve();
    await closing;
    expect(closed).toBe(true);
  } finally {
    recovered.resolve();
    await host.dispose();
    startup.mockRestore();
    await rm(home, { recursive: true, force: true });
  }
});
