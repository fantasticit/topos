import type { TokenTotals } from '@topos/core/observability';
import { createHash } from 'node:crypto';
import type { ToposHost } from '../host.js';
import { listAllSessions, readSessionRecords, isDerivedSessionId } from '../session-logs.js';
import { HostError } from '../errors.js';
import { LocalSnapshots } from '../local-snapshots.js';
import { publishLocalExport } from '../local-export.js';
import { resolveExportDestination } from '../export-destination.js';
import { usageRowsOf } from './records.js';
import { dayOf, matchesUsage } from './filter.js';
import { usageCsv } from './csv.js';
import { usageHistory } from './history.js';
import type { UsageIssue, UsageQuery, UsageRow } from './types.js';

export interface UsageMetadataAccess {
  title(workspaceId: string, sessionId: string): Promise<string | undefined>;
}
const metadata = new WeakMap<ToposHost, UsageMetadataAccess>();
/** 任务模块接入单一标题读取端，不在本模块重做手动标题优先级。 */
export function installUsageMetadataAccess(host: ToposHost, access: UsageMetadataAccess): void {
  metadata.set(host, access);
}

interface UsageSnapshot {
  readonly key: string;
  readonly rows: readonly UsageRow[];
  readonly issues: readonly UsageIssue[];
  readonly generatedAt: number;
  exported?: Promise<Awaited<ReturnType<typeof publishLocalExport>>>;
}
const stores = new WeakMap<ToposHost, LocalSnapshots<UsageSnapshot>>();
function storeOf(host: ToposHost) {
  let store = stores.get(host);
  if (store === undefined) {
    store = new LocalSnapshots();
    stores.set(host, store);
  }
  return store;
}
function queryKey(query: UsageQuery): string {
  const filter: Record<string, unknown> = { ...query };
  delete filter.cursor;
  delete filter.pageSize;
  return JSON.stringify(filter);
}

async function collectRows(host: ToposHost, query: UsageQuery, signal?: AbortSignal) {
  const rows: UsageRow[] = [];
  const issues: UsageIssue[] = [];
  for (const group of await listAllSessions(host)) {
    if (query.workspaceId !== undefined && query.workspaceId !== group.workspaceId) {
      continue;
    }
    if (group.unreadable) {
      issues.push({ code: 'unreadable', count: 1, workspaceId: group.workspaceId });
    }
    for (const sessionId of group.sessionIds) {
      if (query.sessionId !== undefined && query.sessionId !== sessionId) {
        continue;
      }
      signal?.throwIfAborted();
      const records = await readSessionRecords(host, group.workspaceId, sessionId);
      if (records === undefined) {
        issues.push({ code: 'unreadable', count: 1, workspaceId: group.workspaceId, sessionId });
        continue;
      }
      const folded = usageRowsOf(group.workspaceId, sessionId, records);
      if (isDerivedSessionId(sessionId) && folded.rows.length > 0) {
        issues.push({
          code: 'attribution-unknown',
          count: folded.rows.length,
          workspaceId: group.workspaceId,
          sessionId,
        });
      }
      const title = await metadata.get(host)?.title(group.workspaceId, sessionId);
      rows.push(...folded.rows.map((row) => (title === undefined ? row : { ...row, title })));
      issues.push(...folded.issues);
    }
  }
  return { rows, issues };
}

function totalsOf(rows: readonly UsageRow[]): TokenTotals {
  const totals = {
    runs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  for (const row of rows) {
    if (row.tokens === null) {
      continue;
    }
    for (const key of Object.keys(totals) as (keyof TokenTotals)[]) {
      totals[key] += row.tokens[key];
    }
  }
  return totals;
}

function aggregatesOf(rows: readonly UsageRow[], timeZone: string) {
  const groups = new Map<string, UsageRow[]>();
  for (const row of rows) {
    const day = row.settledAt === null ? null : dayOf(row.settledAt, timeZone);
    const key = JSON.stringify([day, row.source.key, row.model, row.workspaceId, row.sessionId]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, values]) => ({
    dimensions: JSON.parse(key) as unknown[],
    tokens: totalsOf(values),
  }));
}

/** 真实日志只读查询；分页复用冻结快照，不因后来追加而跳行。 */
export async function queryUsage(host: ToposHost, query: UsageQuery, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const owner = signal ?? host;
  const store = storeOf(host);
  const key = queryKey(query);
  let snapshot: UsageSnapshot;
  let snapshotId: string;
  let offset = 0;
  if (query.cursor !== undefined) {
    const [id, position] = query.cursor.split(':');
    snapshotId = id ?? '';
    offset = Number(position);
    snapshot = store.get(owner, snapshotId);
    if (
      query.cursor.split(':').length !== 2 ||
      snapshot.key !== key ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > snapshot.rows.length
    ) {
      throw new HostError('USAGE_INVALID_CURSOR', '用量分页已失效。请刷新用量历史后重试。');
    }
  } else {
    const all = await collectRows(host, query, signal);
    const now = Date.now();
    const rows = all.rows.filter((row) => matchesUsage(row, query, now)).sort(compareRows);
    snapshot = { key, rows, issues: all.issues, generatedAt: now };
    snapshotId = store.put(owner, snapshot);
  }
  const totals = totalsOf(snapshot.rows);
  const input = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens;
  const end = offset + query.pageSize;
  const times = snapshot.rows.flatMap((row) => (row.settledAt === null ? [] : [row.settledAt]));
  return structuredClone({
    schemaVersion: 1,
    snapshotId,
    generatedAt: snapshot.generatedAt,
    query,
    rows: snapshot.rows.slice(offset, end),
    totals,
    cacheHitRate: input === 0 ? null : totals.cacheReadTokens / input,
    issues: snapshot.issues,
    since: times.length === 0 ? null : times.reduce((a, b) => Math.min(a, b)),
    nextCursor: end < snapshot.rows.length ? `${snapshotId}:${end}` : null,
    aggregates: aggregatesOf(snapshot.rows, query.timeZone),
    history: usageHistory(snapshot.rows, query.timeZone, snapshot.generatedAt),
  });
}

function compareRows(a: UsageRow, b: UsageRow): number {
  return (
    (b.settledAt ?? -Infinity) - (a.settledAt ?? -Infinity) ||
    a.workspaceId.localeCompare(b.workspaceId) ||
    a.sessionId.localeCompare(b.sessionId) ||
    (a.settledSeq ?? 0) - (b.settledSeq ?? 0) ||
    a.runId.localeCompare(b.runId)
  );
}

export async function exportUsage(
  host: ToposHost,
  snapshotId: string,
  destinationToken: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const snapshot = storeOf(host).get(signal ?? host, snapshotId);
  if (snapshot.exported === undefined) {
    snapshot.exported = resolveExportDestination(host, destinationToken, 'usage', signal ?? host)
      .then((target) => publishLocalExport(target, usageCsv(snapshot.rows), signal))
      .catch((error: unknown) => {
        delete snapshot.exported;
        throw error;
      });
  }
  return snapshot.exported;
}

/** 浏览器下载只读取既有快照，不创建新的筛选或取得宿主写路径权限。 */
export function usageExportPreview(host: ToposHost, snapshotId: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const text = usageCsv(storeOf(host).get(signal ?? host, snapshotId).rows);
  if (Buffer.byteLength(text) > 8 * 1024 * 1024) {
    throw new HostError('USAGE_EXPORT_TOO_LARGE', '导出内容超过上限。请缩小统计范围后重试。');
  }
  return { fileName: 'usage.csv', text, sha256: createHash('sha256').update(text).digest('hex') };
}
