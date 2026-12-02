import path from 'node:path';
import type { ToposHost } from '../host.js';
import { allowedHistoryFile } from './history-facts.js';
import type { CleanupPlan } from './history-types.js';
import { HostError } from '../errors.js';
export function cleanupPlanOf(host: ToposHost, value: unknown): CleanupPlan {
  try {
    const plan = value as CleanupPlan;
    if (
      !plan ||
      plan.schemaVersion !== 1 ||
      plan.userId !== host.userId ||
      typeof plan.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(plan.id) ||
      !Array.isArray(plan.candidates) ||
      !plan.filters ||
      ![7, 30, 90].includes(plan.filters.days) ||
      typeof plan.filters.includeUnarchived !== 'boolean'
    ) {
      throw new Error();
    }
    if (
      ![
        'queued',
        'cancelled',
        'claimed',
        'completed',
        'partial',
        'failed',
        'recovery-required',
      ].includes(plan.phase)
    ) {
      throw new Error();
    }
    if (
      plan.backupDirectory !== undefined &&
      (typeof plan.backupDirectory !== 'string' || !path.isAbsolute(plan.backupDirectory))
    ) {
      throw new Error();
    }
    for (const candidate of plan.candidates) {
      const directory = path
        .relative(
          host.process.home,
          host.process.layout.session(host.userId, candidate.workspaceId, candidate.sessionId).dir,
        )
        .split(path.sep)
        .join('/');
      if (
        candidate.snapshot.directory !== directory ||
        !Array.isArray(candidate.snapshot.files) ||
        candidate.snapshot.files.length === 0 ||
        !candidate.snapshot.files.every(validFile)
      ) {
        throw new Error();
      }
    }
    return plan;
  } catch {
    throw new HostError('STORAGE_CORRUPT', '清理计划无法读取，请保留原数据并检查维护记录。');
  }
}
function validFile(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const file = raw as { name: unknown; bytes: number; digest: unknown };
  return (
    typeof file.name === 'string' &&
    allowedHistoryFile(file.name) &&
    Number.isSafeInteger(file.bytes) &&
    file.bytes >= 0 &&
    typeof file.digest === 'string' &&
    /^[a-f0-9]{64}$/.test(file.digest)
  );
}
