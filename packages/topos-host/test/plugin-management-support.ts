import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ToposHost } from '@/host.js';

/** 管理控制面不监听网络；与会话夹具的端口预探测分开。 */
export async function withManagementHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
): Promise<T> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-management-'));
  const host = new ToposHost({
    home,
    homedir: home,
    userId: 'u1',
    env: {},
    deferPluginBackgroundServices: true,
  });
  try {
    return await run(host, home);
  } finally {
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}
