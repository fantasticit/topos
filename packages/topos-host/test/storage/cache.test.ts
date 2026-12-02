import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import type { StorageMaintenanceContribution } from '@topos/plugin-node-api';
import { ToposHost } from '@/host';
import { clearStorageCache, previewStorageCache } from '@/storage/cache';
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it('缓存令牌绑定 owner 和插件代，失效条目不调用新代，其他 owner 可继续', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cache-owner-'));
  roots.push(home);
  const registry = createPluginContributionRegistry();
  const firstClear = vi.fn(async () => 'deleted');
  const secondClear = vi.fn<NonNullable<StorageMaintenanceContribution['clear']>>(
    async () => 'in-use',
  );
  const replacementClear = vi.fn(async () => 'deleted');
  const entry = {
    id: 'same',
    title: '可重建缓存',
    bytes: 4,
    fingerprint: 'first',
    clearable: true,
  };
  const remove = registry.register(
    { id: 'fixture-a', version: '1', generation: 1 },
    'storage-maintenance',
    'cache',
    { protocolVersion: 1, preview: async () => [entry], clear: firstClear },
  );
  registry.register(
    { id: 'fixture-b', version: '1', generation: 1 },
    'storage-maintenance',
    'cache',
    { protocolVersion: 1, preview: async () => [entry], clear: secondClear },
  );
  const host = new ToposHost({
    home,
    homedir: home,
    userId: 'alpha',
    env: {},
    pluginContributions: registry,
  });
  try {
    const preview = await previewStorageCache(host);
    expect(new Set(preview.entries.map((item) => item.id)).size).toBe(2);
    await expect(clearStorageCache(host, preview.id, ['../outside'])).rejects.toMatchObject({
      code: 'STORAGE_INVALID',
    });
    remove();
    registry.register(
      { id: 'fixture-a', version: '2', generation: 2 },
      'storage-maintenance',
      'cache',
      { protocolVersion: 1, preview: async () => [entry], clear: replacementClear },
    );
    const result = await clearStorageCache(
      host,
      preview.id,
      preview.entries.map((item) => item.id),
    );
    expect(result.items.map((item) => item.status)).toEqual(['unavailable', 'in-use']);
    expect(firstClear).not.toHaveBeenCalled();
    expect(replacementClear).not.toHaveBeenCalled();
    expect(secondClear.mock.calls[0]?.[0]).toMatchObject({ userId: 'alpha' });
    expect(result.items.every((item) => item.reclaimedBytes === undefined)).toBe(true);
    await expect(
      clearStorageCache(
        host,
        preview.id,
        preview.entries.map((item) => item.id),
      ),
    ).rejects.toMatchObject({ code: 'STORAGE_STALE' });
  } finally {
    await host.dispose();
  }
});
