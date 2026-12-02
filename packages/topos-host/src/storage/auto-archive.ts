import { createLocalHistoryMaintenance } from '@topos/core/deploy';
import { markSessionArchived, archivedSessionKey } from '../archived-sessions.js';
import type { ToposHost } from '../host.js';
import { readStoragePreferences, storageKey } from './preferences.js';
import { scanCandidate, startHistoryScan } from './history-scan.js';
import type { ProcessContext } from '@topos/core';
import { storageMutationsStopped } from './lifecycle.js';

const running = new WeakMap<ProcessContext, Promise<ArchiveSummary>>();
export interface ArchiveSummary {
  readonly checkedAt: number;
  readonly archived: number;
  readonly retained: number;
  readonly failed: number;
}
export function runAutoArchive(host: ToposHost): Promise<ArchiveSummary> {
  const current = running.get(host.process);
  if (current) {
    return current;
  }
  const pending = archive(host).finally(() => running.delete(host.process));
  running.set(host.process, pending);
  return pending;
}
export async function waitForPendingArchive(runtime: ProcessContext): Promise<void> {
  await running.get(runtime);
}
async function archive(host: ToposHost): Promise<ArchiveSummary> {
  const prefs = await readStoragePreferences(host.process.docs, host.userId);
  const summary = { checkedAt: Date.now(), archived: 0, retained: 0, failed: 0 };
  if (!prefs.archive.enabled) {
    return summary;
  }
  const operation = startHistoryScan(
    host,
    { days: prefs.archive.days, includeUnarchived: true },
    true,
  );
  await operation.finished;
  const scan = operation.scan;
  summary.failed = scan.issues.length;
  for (const candidate of scan.candidates.filter((entry) => !entry.archived)) {
    try {
      const key = archivedSessionKey(
        await host.workspaceOf(candidate.workspaceId),
        candidate.sessionId,
      );
      // 候选重验会读取维护快照，先取得独占租约，再进入归档标记事务。
      await createLocalHistoryMaintenance(host.process.home).runExclusive(async () => {
        await host.process.docs.runExclusive?.(key, async () => {
          const policy = await readStoragePreferences(host.process.docs, host.userId);
          const current = await scanCandidate(
            host,
            candidate.workspaceId,
            candidate.sessionId,
            scan.filters,
            Date.now(),
          );
          if (
            storageMutationsStopped(host.process) ||
            policy.revision !== prefs.revision ||
            !policy.archive.enabled ||
            !current ||
            current.snapshot.fingerprint !== candidate.snapshot.fingerprint
          ) {
            summary.retained++;
            return;
          }
          if (host.sessions.get(candidate.sessionId)?.workspaceId === candidate.workspaceId) {
            await host.archiveSession(candidate.sessionId);
          } else {
            await markSessionArchived(
              await host.workspaceOf(candidate.workspaceId),
              candidate.sessionId,
            );
          }
          summary.archived++;
        });
      });
    } catch {
      summary.failed++;
    }
  }
  await host.process.docs.write(
    storageKey(host.userId, 'archive-state.json'),
    JSON.stringify(summary),
  );
  if (summary.archived > 0) {
    host.emitCatalog('storage');
  }
  return summary;
}
