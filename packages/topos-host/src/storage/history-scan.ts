import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { listWorkspaceIds } from '@topos/core';
import { createLocalHistoryMaintenance } from '@topos/core/deploy';
import type { ToposHost } from '../host.js';
import { HostError } from '../errors.js';
import { allowedHistoryFile, historyFacts, liveProtection } from './history-facts.js';
import type { HistoryCandidate, HistoryFilters, HistoryScan } from './history-types.js';
import { readTaskTitle } from '../task-title.js';
import { protectionSnapshot } from './protection.js';
import { historyRestoredAt } from './restored-history.js';

const scans = new WeakMap<ToposHost, Map<string, HistoryScan>>();
export async function scanCandidate(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  filters: HistoryFilters,
  now: number,
): Promise<HistoryCandidate | undefined> {
  if (await liveProtection(host, workspaceId, sessionId)) {
    return undefined;
  }
  const directory = path
    .relative(
      host.process.home,
      host.process.layout.session(host.userId, workspaceId, sessionId).dir,
    )
    .split(path.sep)
    .join('/');
  const all = await host.process.docs.list(directory);
  const names = all.map((key) => key.slice(directory.length + 1));
  if (!names.includes('events-00000.jsonl') || names.some((name) => !allowedHistoryFile(name))) {
    return undefined;
  }
  const archived = names.includes('archived');
  if (!archived && !filters.includeUnarchived) {
    return undefined;
  }
  const facts = await historyFacts(host.process.home, directory, names);
  facts.lastActivity = Math.max(
    facts.lastActivity,
    await historyRestoredAt(host, workspaceId, sessionId),
  );
  if (facts.unresolved || facts.lastActivity > now - filters.days * 86_400_000) {
    return undefined;
  }
  const snapshot = await createLocalHistoryMaintenance(host.process.home).snapshot(
    directory,
    names,
  );
  // 文件修改时间也是活动事实，不能仅靠旧事件时间把新输入列为候选。
  if (
    snapshot.files.some(
      (file) => file.name !== 'archived' && file.modifiedAt > now - filters.days * 86_400_000,
    )
  ) {
    return undefined;
  }
  return {
    id: randomUUID(),
    workspaceId,
    workspaceName: (await host.workspaceOf(workspaceId)).manifest.name,
    sessionId,
    archived,
    title: (await readTaskTitle(host, { workspaceId, sessionId })) ?? facts.title,
    lastActivity: facts.lastActivity,
    bytes: snapshot.files.reduce((sum, file) => sum + file.bytes, 0),
    snapshot,
  };
}

async function collect(host: ToposHost, scan: HistoryScan): Promise<void> {
  try {
    if (!(await protectionSnapshot(host)).complete) {
      scan.phase = 'partial';
      scan.issues.push(
        '部分窗口尚未提供完整的任务保留状态，已保留所有历史。请完成窗口状态同步后重新扫描。',
      );
      return;
    }
    for (const workspaceId of await listWorkspaceIds(host.process, host.userId)) {
      const prefix = host.process.layout.workspace(host.userId, workspaceId).sessions;
      const relative = path.relative(host.process.home, prefix);
      const files = await host.process.docs.list(relative);
      const sessionIds = new Set(
        files
          .map((file) => path.relative(relative, file).split(path.sep)[0])
          .filter((id): id is string => Boolean(id)),
      );
      for (const sessionId of sessionIds) {
        if (scan.phase === 'cancelled') {
          return;
        }
        scan.examined++;
        try {
          const candidate = await scanCandidate(
            host,
            workspaceId,
            sessionId,
            scan.filters,
            scan.createdAt,
          );
          if (candidate) {
            scan.candidates.push(candidate);
          }
        } catch {
          scan.issues.push('部分任务历史无法读取，已保留原文件。请检查目录权限后重新扫描。');
        }
      }
    }
    if (scan.phase === 'scanning') {
      scan.phase = scan.issues.length ? 'partial' : 'ready';
    }
  } catch {
    if (scan.phase !== 'cancelled') {
      scan.phase = 'failed';
      scan.issues.push('无法完成扫描，请检查本机存储权限后重试。');
    }
  }
}

export function startHistoryScan(host: ToposHost, filters: HistoryFilters, privateScan = false) {
  if (![7, 30, 90].includes(filters.days) || typeof filters.includeUnarchived !== 'boolean') {
    throw new HostError('STORAGE_INVALID', '扫描条件无效，请重新选择。');
  }
  let owned = scans.get(host);
  if (!owned) {
    owned = new Map();
    scans.set(host, owned);
  }
  if (!privateScan) {
    for (const scan of owned.values()) {
      if (scan.phase === 'scanning') {
        scan.phase = 'cancelled';
      }
    }
    owned.clear();
  }
  const scan: HistoryScan = {
    id: randomUUID(),
    filters: { ...filters },
    phase: 'scanning',
    createdAt: Date.now(),
    examined: 0,
    candidates: [],
    issues: [],
  };
  if (!privateScan) {
    owned.set(scan.id, scan);
  }
  return { id: scan.id, scan, finished: collect(host, scan) };
}
export function historyScanStatus(host: ToposHost, id: string): HistoryScan {
  const scan = scans.get(host)?.get(id);
  if (!scan) {
    throw new HostError('STORAGE_STALE', '扫描结果已失效，请重新扫描任务历史。');
  }
  return scan;
}
export function cancelHistoryScan(host: ToposHost, id: string): void {
  const scan = historyScanStatus(host, id);
  if (scan.phase === 'scanning') {
    scan.phase = 'cancelled';
  }
}
