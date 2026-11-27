import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DocStore } from '@topos/core';
import { ToposHost, type HostOptions } from '@/host.js';
import { waitForAuditCleanup } from '@/../test/setup-audit-cleanup.js';

/** 模型管理不监听网络，避免把受限环境的端口策略误报成模型行为失败。 */
export async function withModelHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: Partial<HostOptions> = {},
): Promise<T> {
  const home = await mkdtemp(join(tmpdir(), 'topos-model-management-'));
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    deferPluginBackgroundServices: true,
    ...options,
  });
  try {
    return await run(host, home);
  } finally {
    await waitForAuditCleanup();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}

export function modelDocs(): DocStore & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    read: async (key) => entries.get(key) ?? null,
    write: async (key, value) => {
      entries.set(key, value);
    },
    exists: async (key) => entries.has(key),
    delete: async (key) => entries.delete(key),
    list: async (prefix = '') => [...entries.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}
