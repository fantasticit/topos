import { effectiveStorageDirectories } from './effective-directories.js';
import type { ToposHost } from '../host.js';
import { HostError } from '../errors.js';
import { revealCommandOf, revealPath } from '../reveal.js';
import {
  readStoragePreferences,
  updateStoragePreferences,
  storageKey,
  type StoragePreferencePatch,
} from './preferences.js';
import { storageUsage } from './usage.js';
import { runAutoArchive } from './auto-archive.js';
import { cancelHistoryScan, historyScanStatus, startHistoryScan } from './history-scan.js';
import {
  cancelCleanup,
  readCleanupPlan,
  scheduleCleanup,
  type CleanupSelection,
} from './history-plan.js';
import { clearStorageCache, previewStorageCache } from './cache.js';
import type { CleanupPlan, HistoryFilters } from './history-types.js';
import { cleanupPlanOf } from './history-plan-validation.js';

type Handler = (host: ToposHost, params: Record<string, unknown>) => unknown;
function text(params: Record<string, unknown>, key: string): string {
  if (typeof params[key] !== 'string' || params[key] === '') {
    throw new HostError('STORAGE_INVALID', '请求无效，请刷新存储设置后重试。');
  }
  return params[key];
}
function planView(plan: CleanupPlan | undefined) {
  if (!plan) {
    return null;
  }
  return {
    id: plan.id,
    phase: plan.phase,
    createdAt: plan.createdAt,
    finishedAt: plan.finishedAt,
    count: plan.candidates.length,
    reclaimedBytes: plan.reclaimedBytes,
    backupDirectory: plan.verifiedBackupDirectory,
    message: plan.message,
    outcomes: plan.outcomes,
  };
}
const handlers: Record<string, Handler> = {
  'storage.directories.read': (host) => effectiveStorageDirectories(host),
  'storage.preferences.read': (host) => readStoragePreferences(host.process.docs, host.userId),
  'storage.preferences.update': async (host, params) => {
    if (
      !Number.isSafeInteger(params.revision) ||
      !params.patch ||
      typeof params.patch !== 'object'
    ) {
      throw new HostError('STORAGE_INVALID', '偏好保存请求无效，请刷新后重试。');
    }
    const result = await updateStoragePreferences(
      host.process,
      host.userId,
      params.revision as number,
      params.patch as StoragePreferencePatch,
    );
    host.emitCatalog('storage');
    return result;
  },
  'storage.directory.reveal': async (host, params) => {
    const prefs = await readStoragePreferences(host.process.docs, host.userId);
    const directories = await effectiveStorageDirectories(host);
    const kind = text(params, 'kind');
    const target =
      kind === 'backup'
        ? prefs.backupDirectory
        : directories[kind as keyof typeof directories]?.path;
    if (!target) {
      throw new HostError('STORAGE_DIRECTORY', '尚未设置该位置，请先选择本机目录。');
    }
    const command = revealCommandOf(process.platform, target, false);
    if (!command) {
      throw new HostError(
        'STORAGE_UNSUPPORTED',
        '当前环境不支持打开目录，请在文件管理器中打开所示位置。',
      );
    }
    await revealPath(command);
    return { ok: true };
  },
  'storage.usage.refresh': (host) => storageUsage(host),
  'storage.archive.status': async (host) => {
    const raw = await host.process.docs.read(storageKey(host.userId, 'archive-state.json'));
    return raw === null ? null : (JSON.parse(raw) as unknown);
  },
  'storage.archive.run': (host) => runAutoArchive(host),
  'storage.history.scan': (host, params) => ({
    id: startHistoryScan(host, params as unknown as HistoryFilters).id,
  }),
  'storage.history.status': (host, params) => {
    const scan = historyScanStatus(host, text(params, 'id'));
    return {
      ...scan,
      candidates: scan.candidates.map(({ snapshot: _snapshot, ...candidate }) => candidate),
    };
  },
  'storage.history.cancel': (host, params) => {
    cancelHistoryScan(host, text(params, 'id'));
    return { ok: true };
  },
  'storage.history.schedule': async (host, params) =>
    planView(await scheduleCleanup(host, params as unknown as CleanupSelection)),
  'storage.history.plan': async (host) => planView(await readCleanupPlan(host)),
  'storage.history.cancel-plan': async (host, params) =>
    planView(await cancelCleanup(host, text(params, 'id'))),
  'storage.history.receipts': async (host) => {
    const keys = await host.process.docs.list(storageKey(host.userId, 'cleanup', 'receipts'));
    const result = [];
    for (const key of keys) {
      const raw = await host.process.docs.read(key);
      if (raw) {
        result.push(planView(cleanupPlanOf(host, JSON.parse(raw))));
      }
    }
    return result;
  },
  'storage.cache.preview': (host) => previewStorageCache(host),
  'storage.cache.clear': (host, params) =>
    clearStorageCache(host, text(params, 'id'), params.ids as readonly string[]),
};
export const STORAGE_METHODS = Object.keys(handlers);
export async function handleStorage(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const handler = handlers[method];
  if (!handler) {
    throw new HostError('METHOD_NOT_FOUND', '此操作尚未提供，请刷新后重试。');
  }
  return handler(host, params);
}
