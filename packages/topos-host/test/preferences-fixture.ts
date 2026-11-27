import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ToposHost, type HostOptions } from '@/host.js';
import type { ModelTransport } from '@topos/core';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { disposeTestHost } from '@test/support.js';

/** 本组不启动监听服务，无需测试夹具的锁端口预检。 */
export async function withPreferenceHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  transport?: ModelTransport,
  options: Pick<HostOptions, 'pluginContributions' | 'driver'> & {
    readonly pluginCatalog?: readonly PluginRuntimeCatalogEntry[];
  } = {},
): Promise<T> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-preferences-'));
  const { pluginCatalog, ...hostOptions } = options;
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    deferPluginBackgroundServices: true,
    ...hostOptions,
    ...(transport === undefined ? {} : { transport }),
  });
  if (pluginCatalog !== undefined) {
    installPluginCatalog(host, pluginCatalog);
  }
  try {
    return await run(host, home);
  } finally {
    await disposeTestHost(host, home);
  }
}
