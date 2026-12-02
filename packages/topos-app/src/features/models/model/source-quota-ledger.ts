/**
 * 来源额度的本地账本：每次读取结果怎么并进上一份。
 *
 * - 读取成功的引擎：它的快照整份换成新的（来源不再出现即移除）。
 * - 读取失败的引擎：保留它的旧快照，但有效的一律转为「尚未更新」——旧值无法再证明仍有效；
 *   没有旧值的来源由 `quotaOf` 给出「暂不可用」。
 * - 整次调用失败（宿主不认这个方法、断连）：所有有效快照转为尚未更新，没有快照仍是没有。
 * 不按时长判过期；重置时刻已过的判定在渲染时由 `effectiveQuota` 做。
 */
import type { SourceQuotaSnapshot } from '@topos/ui/platform/host/contracts/source-quota.js';
import type { SourceQuotaReading } from '@/platform/host/contracts/source-quotas.js';

export interface QuotaLedger {
  /** 键：拥有者 + 来源。 */
  readonly snapshots: ReadonlyMap<string, SourceQuotaSnapshot>;
  /** 键：拥有者 + 引擎。最近一次读取失败的引擎。 */
  readonly failed: ReadonlySet<string>;
}

export const EMPTY_LEDGER: QuotaLedger = { snapshots: new Map(), failed: new Set() };

const sourceKey = (owner: string, sourceId: string) => `${owner}\u0000${sourceId}`;
const engineKey = (owner: string, engineId: string) => `${owner}\u0000${engineId}`;

function staled(snapshot: SourceQuotaSnapshot): SourceQuotaSnapshot {
  if (snapshot.state !== 'available') {
    return snapshot;
  }
  return {
    owner: snapshot.owner,
    engineId: snapshot.engineId,
    sourceId: snapshot.sourceId,
    state: 'stale',
    ...(snapshot.resetsAt === undefined ? {} : { resetsAt: snapshot.resetsAt }),
    ...(snapshot.capturedAt === undefined ? {} : { capturedAt: snapshot.capturedAt }),
  };
}

export function settleQuotaReading(
  previous: QuotaLedger,
  reading: SourceQuotaReading | undefined,
): QuotaLedger {
  if (reading === undefined) {
    return {
      snapshots: new Map([...previous.snapshots].map(([key, one]) => [key, staled(one)])),
      failed: previous.failed,
    };
  }
  const failed = new Set(reading.failures.map((one) => engineKey(one.owner, one.engineId)));
  const snapshots = new Map<string, SourceQuotaSnapshot>();
  for (const [key, one] of previous.snapshots) {
    if (failed.has(engineKey(one.owner, one.engineId))) {
      snapshots.set(key, staled(one));
    }
  }
  for (const one of reading.quotas) {
    snapshots.set(sourceKey(one.owner, one.sourceId), one);
  }
  return { snapshots, failed };
}

/** 某个引擎行所属来源的快照；引擎读取失败且没有旧值时为「暂不可用」，否则没有即不显示。 */
export function quotaOf(
  ledger: QuotaLedger,
  row: { readonly owner: string; readonly engineId: string; readonly sourceId: string },
): SourceQuotaSnapshot | undefined {
  const known = ledger.snapshots.get(sourceKey(row.owner, row.sourceId));
  if (known !== undefined) {
    return known;
  }
  return ledger.failed.has(engineKey(row.owner, row.engineId))
    ? { owner: row.owner, engineId: row.engineId, sourceId: row.sourceId, state: 'unavailable' }
    : undefined;
}
