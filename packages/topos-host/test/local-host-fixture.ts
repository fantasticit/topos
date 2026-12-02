import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ToposHost } from '@/host.js';
import type { HostOptions } from '@/host-options.js';
import { disposeTestHost } from '@/../test/support.js';

/** 直接验证宿主与真实存储，不启动守护进程或占用单实例端口。 */
export async function withLocalHost(
  run: (host: ToposHost) => Promise<void>,
  options: Pick<HostOptions, 'userId' | 'pluginContributions' | 'transport' | 'sandbox'> = {},
) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-local-'));
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    ...options,
    deferPluginBackgroundServices: true,
  });
  try {
    await run(host);
  } finally {
    await disposeTestHost(host, home);
  }
}
