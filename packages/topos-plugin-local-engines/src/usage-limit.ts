/**
 * 账号用量上限登记的形状与「是否仍在上限内」的唯一判据（切片 C4-1）。
 * 用户运行时的登记（`quota/usage-limits.ts`）与输入框恢复行（`surface/model/engine-view.ts`）都用这一处。
 */
export interface UsageLimit {
  /** 登记时刻（毫秒）。 */
  readonly recordedAt: number;
  /** 重置时刻（毫秒）；程序与额度都说不出时缺席。 */
  readonly resetsAt?: number;
}

/** 没有重置时刻即一直算在上限内，直到别的条件（下一轮成功、额度恢复）清除；到达重置时刻即不算。 */
export function usageLimitActive(limit: UsageLimit, now: number): boolean {
  return limit.resetsAt === undefined || now < limit.resetsAt;
}
