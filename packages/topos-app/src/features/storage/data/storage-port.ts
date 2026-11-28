import type { StoragePort } from '../model/types.js';
export type StorageCall = (method: string, params: Record<string, unknown>) => Promise<unknown>;
/** 所有事实从当前连接取得；断连或不支持时拒绝，不合成空容量或成功。 */
export function createStoragePort(call: StorageCall, connectionKey?: object): StoragePort {
  const read = <T>(method: string, params: Record<string, unknown> = {}) =>
    call(`storage.${method}`, params) as Promise<T>;
  return {
    connectionKey,
    restartReadiness: () => call('desktop.restart.readiness', {}),
    preferences: () => read('preferences.read'),
    directories: () => read('directories.read'),
    update: (revision, patch) => read('preferences.update', { revision, patch }),
    usage: () => read('usage.refresh'),
    reveal: (kind) => read('directory.reveal', { kind }),
    archiveStatus: () => read('archive.status'),
    archiveNow: () => read('archive.run'),
    scan: (days, includeUnarchived) => read('history.scan', { days, includeUnarchived }),
    scanStatus: (id) => read('history.status', { id }),
    cancelScan: (id) => read('history.cancel', { id }),
    schedule: (params) => read('history.schedule', params),
    plan: () => read('history.plan'),
    cancelPlan: (id) => read('history.cancel-plan', { id }),
    receipts: () => read('history.receipts'),
    previewCache: () => read('cache.preview'),
    clearCache: (id, ids) => read('cache.clear', { id, ids }),
  };
}
