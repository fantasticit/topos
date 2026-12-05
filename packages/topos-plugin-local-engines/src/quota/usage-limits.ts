/**
 * **用户运行时里每款引擎的「上一轮撞了账号用量上限」登记**（切片 C4-1）。
 *
 * 只在内存：用量上限是运行期观测，与额度快照同类；不写进检测结论（那份记「装没装、登没登录」，
 * 写进去会把引擎判成不可用、改动设置页）。重启即丢，下一次撞上限时立即重现。
 *
 * 消失条件：到达重置时刻；该引擎下一轮成功；额度读数晚于登记且没有任何窗口耗尽（只有能证明
 * 「全部窗口都未耗尽」的引擎才用这一条，见 `recoveredSince`）。
 */
export interface UsageLimit {
  /** 登记时刻（毫秒）。 */
  readonly recordedAt: number;
  /** 重置时刻（毫秒）；程序与额度都说不出时缺席。 */
  readonly resetsAt?: number;
}

export interface UsageLimitQuotas {
  /** 程序没报时刻时，从额度里已耗尽的窗口取（只有能读出各窗口用量的引擎给）。 */
  exhaustedResetsAt?(engineId: string): number | undefined;
  /** 额度读数晚于 `since` 且所有窗口都未耗尽；说不准就交回 false。 */
  recoveredSince?(engineId: string, since: number): boolean;
}

export interface EngineUsageLimits {
  record(engineId: string, resetsAt: number | undefined): void;
  succeeded(engineId: string): void;
  read(engineId: string): UsageLimit | undefined;
}

export function createEngineUsageLimits(options: {
  readonly now?: () => number;
  readonly quotas?: UsageLimitQuotas;
}): EngineUsageLimits {
  const now = options.now ?? Date.now;
  const limits = new Map<string, UsageLimit>();
  return {
    record(engineId, resetsAt) {
      const at = resetsAt ?? options.quotas?.exhaustedResetsAt?.(engineId);
      limits.set(engineId, { recordedAt: now(), ...(at === undefined ? {} : { resetsAt: at }) });
    },
    succeeded(engineId) {
      limits.delete(engineId);
    },
    read(engineId) {
      const limit = limits.get(engineId);
      if (limit === undefined) {
        return undefined;
      }
      const reset = limit.resetsAt !== undefined && now() >= limit.resetsAt;
      if (reset || options.quotas?.recoveredSince?.(engineId, limit.recordedAt) === true) {
        limits.delete(engineId);
        return undefined;
      }
      return limit;
    },
  };
}
