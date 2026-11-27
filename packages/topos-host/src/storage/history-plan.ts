import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { ToposHost } from '../host.js';
import { createLocalHistoryMaintenance } from '@topos/core/deploy';
import { HostError } from '../errors.js';
import { historyScanStatus, scanCandidate } from './history-scan.js';
import { storageKey, readStoragePreferences } from './preferences.js';
import { validateStorageDirectory } from './directories.js';
import type { CleanupPlan } from './history-types.js';
import { cleanupPlanOf } from './history-plan-validation.js';

export interface CleanupSelection {
  readonly scanId: string;
  readonly ids: readonly string[];
  readonly requestId: string;
  readonly backup: boolean;
  readonly acknowledgeNoBackup?: boolean;
  readonly acknowledgeUnarchived?: boolean;
}
export function cleanupKey(host: ToposHost): string {
  return storageKey(host.userId, 'cleanup', 'pending.json');
}
export async function readCleanupPlan(host: ToposHost): Promise<CleanupPlan | undefined> {
  const raw = await host.process.docs.read(cleanupKey(host));
  if (raw === null) {
    return undefined;
  }
  try {
    return cleanupPlanOf(host, JSON.parse(raw));
  } catch {
    throw new HostError('STORAGE_CORRUPT', '清理计划无法读取，请保留原数据并检查维护记录。');
  }
}
export async function writeCleanupPlan(host: ToposHost, plan: CleanupPlan): Promise<void> {
  await host.process.docs.write(cleanupKey(host), JSON.stringify(plan));
  if (plan.phase !== 'queued' && plan.phase !== 'claimed') {
    await host.process.docs.write(
      storageKey(host.userId, 'cleanup', 'receipts', `${plan.id}.json`),
      JSON.stringify(plan),
    );
  }
}
export function exclusivePlan<T>(host: ToposHost, task: () => Promise<T>): Promise<T> {
  if (!host.process.docs.runExclusive) {
    throw new HostError('STORAGE_UNSUPPORTED', '当前存储不支持安全维护，请使用本机存储后重试。');
  }
  const runExclusive = host.process.docs.runExclusive;
  return createLocalHistoryMaintenance(host.process.home).runExclusive(() =>
    runExclusive(cleanupKey(host), task),
  );
}
export async function scheduleCleanup(
  host: ToposHost,
  selection: CleanupSelection,
): Promise<CleanupPlan> {
  if (
    typeof selection.requestId !== 'string' ||
    selection.requestId.length < 1 ||
    selection.requestId.length > 128
  ) {
    throw new HostError('STORAGE_INVALID', '确认请求无效，请重新选择任务。');
  }
  return exclusivePlan(host, async () => {
    const digest = selectionDigest([
      `scan:${selection.scanId}`,
      ...(Array.isArray(selection.ids) ? selection.ids.map((id) => `candidate:${id}`) : []),
      `backup:${String(selection.backup)}`,
      `no-backup:${String(selection.acknowledgeNoBackup === true)}`,
      `unarchived:${String(selection.acknowledgeUnarchived === true)}`,
    ]);
    const previous = await readCleanupPlan(host);
    if (previous?.requestId === selection.requestId) {
      if (previous.requestDigest !== digest) {
        throw new HostError('STORAGE_CONFLICT', '确认内容已变化，请重新选择并确认清理范围。');
      }
      return previous;
    }
    if (previous && ['queued', 'claimed', 'recovery-required'].includes(previous.phase)) {
      throw new HostError('STORAGE_PENDING', '已有清理安排，请先处理或撤销该安排。');
    }
    const scan = historyScanStatus(host, selection.scanId);
    validateSelection(scan.phase, scan.createdAt, selection);
    const candidates = selection.ids.map((id) => scan.candidates.find((entry) => entry.id === id));
    if (candidates.some((entry) => !entry)) {
      throw new HostError('STORAGE_INVALID', '所选任务不属于本次扫描，请重新选择。');
    }
    const selected = candidates.filter((entry) => entry !== undefined);
    if (
      (!selection.backup && selection.acknowledgeNoBackup !== true) ||
      (selected.some((entry) => !entry.archived) && selection.acknowledgeUnarchived !== true)
    ) {
      throw new HostError('STORAGE_CONFIRM', '请确认所选任务及备份风险后再安排清理。');
    }
    for (const candidate of selected) {
      const current = await scanCandidate(
        host,
        candidate.workspaceId,
        candidate.sessionId,
        scan.filters,
        Date.now(),
      );
      if (!current || current.snapshot.fingerprint !== candidate.snapshot.fingerprint) {
        throw new HostError('STORAGE_STALE', '任务历史或保留状态已变化，请重新扫描。');
      }
    }
    const prefs = await readStoragePreferences(host.process.docs, host.userId);
    const backupDirectory = selection.backup
      ? (prefs.backupDirectory ??
        path.join(host.process.layout.user(host.userId).dir, 'desktop-storage', 'backups'))
      : undefined;
    if (selection.backup && prefs.backupDirectory) {
      await validateStorageDirectory(host.process, prefs.backupDirectory);
    }
    const plan: CleanupPlan = {
      schemaVersion: 1,
      id: randomUUID(),
      requestId: selection.requestId,
      requestDigest: digest,
      userId: host.userId,
      createdAt: Date.now(),
      filters: scan.filters,
      candidates: selected,
      phase: 'queued',
      ...(backupDirectory ? { backupDirectory } : {}),
    };
    await writeCleanupPlan(host, plan);
    return plan;
  });
}
export async function cancelCleanup(host: ToposHost, id: string): Promise<CleanupPlan> {
  return exclusivePlan(host, async () => {
    const plan = await readCleanupPlan(host);
    if (!plan || plan.id !== id) {
      throw new HostError('STORAGE_STALE', '清理安排已变化，请刷新后重试。');
    }
    if (plan.phase === 'cancelled') {
      return plan;
    }
    if (plan.phase !== 'queued') {
      throw new HostError('STORAGE_CLAIMED', '清理已经开始，无法撤销。请查看清理记录。');
    }
    plan.phase = 'cancelled';
    plan.finishedAt = Date.now();
    await writeCleanupPlan(host, plan);
    return plan;
  });
}
/** 可供其他分段绑定选择确认；不暴露路径或正文。 */
export function selectionDigest(ids: readonly string[]): string {
  return createHash('sha256')
    .update(JSON.stringify([...ids].sort()))
    .digest('hex');
}
function validateSelection(phase: string, createdAt: number, selection: CleanupSelection): void {
  if (
    phase !== 'ready' ||
    Date.now() - createdAt > 15 * 60_000 ||
    !Array.isArray(selection.ids) ||
    selection.ids.length === 0 ||
    new Set(selection.ids).size !== selection.ids.length ||
    typeof selection.backup !== 'boolean'
  ) {
    throw new HostError('STORAGE_STALE', '扫描未完成或选择已失效，请重新扫描。');
  }
}
