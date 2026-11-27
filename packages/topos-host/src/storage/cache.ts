import { randomUUID } from 'node:crypto';
import type { StorageCacheEntry } from '@topos/plugin-node-api';
import type { ToposHost } from '../host.js';
import { HostError } from '../errors.js';
import { maintenanceProviders } from './providers.js';

type Provider = ReturnType<typeof maintenanceProviders>[number];
interface BoundEntry {
  readonly id: string;
  readonly entry: StorageCacheEntry;
  readonly provider: Provider;
}
interface CachePreview {
  readonly id: string;
  readonly createdAt: number;
  readonly entries: readonly BoundEntry[];
}
const previews = new WeakMap<ToposHost, CachePreview>();
export async function previewStorageCache(host: ToposHost) {
  const entries: BoundEntry[] = [];
  const issues: string[] = [];
  for (const provider of maintenanceProviders(host)) {
    if (!provider.contribution.preview) {
      continue;
    }
    try {
      const owned = await provider.contribution.preview({
        process: host.process,
        userId: host.userId,
      });
      for (const entry of owned) {
        if (
          !entry ||
          typeof entry.id !== 'string' ||
          typeof entry.fingerprint !== 'string' ||
          (entry.bytes !== undefined && (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0))
        ) {
          throw new Error();
        }
        entries.push({ id: randomUUID(), entry, provider });
      }
    } catch {
      issues.push('部分缓存无法预览，已保留这些文件。请刷新后重试。');
    }
  }
  const preview = { id: randomUUID(), createdAt: Date.now(), entries };
  previews.set(host, preview);
  return {
    id: preview.id,
    checkedAt: preview.createdAt,
    issues,
    entries: entries.map(({ id, entry, provider }) => ({
      id,
      title: entry.title,
      bytes: entry.bytes,
      clearable: entry.clearable && Boolean(provider.contribution.clear),
      reason: entry.reason,
    })),
  };
}
export async function clearStorageCache(host: ToposHost, id: string, ids: readonly string[]) {
  const preview = previews.get(host);
  if (
    !preview ||
    preview.id !== id ||
    Date.now() - preview.createdAt > 5 * 60_000 ||
    !Array.isArray(ids) ||
    ids.length === 0 ||
    new Set(ids).size !== ids.length
  ) {
    throw new HostError('STORAGE_STALE', '缓存预览已失效，请重新预览。');
  }
  const selected = ids.map((key) => preview.entries.find((entry) => entry.id === key));
  if (selected.some((entry) => !entry || !entry.entry.clearable)) {
    throw new HostError('STORAGE_INVALID', '所选缓存不可清理，请重新选择。');
  }
  previews.delete(host);
  const result = [];
  for (const bound of selected) {
    if (!bound) {
      continue;
    }
    const current = maintenanceProviders(host).find(
      (provider) =>
        provider === bound.provider ||
        (provider.value === bound.provider.value && provider.plugin === bound.provider.plugin),
    );
    let status: 'deleted' | 'changed' | 'in-use' | 'failed' | 'unavailable' = 'unavailable';
    if (current?.contribution.clear) {
      try {
        status = await current.contribution.clear(
          { process: host.process, userId: host.userId },
          bound.entry,
        );
      } catch {
        status = 'failed';
      }
    }
    result.push({
      id: bound.id,
      status,
      reclaimedBytes: status === 'deleted' ? bound.entry.bytes : undefined,
    });
  }
  host.emitCatalog('storage');
  return { items: result };
}
