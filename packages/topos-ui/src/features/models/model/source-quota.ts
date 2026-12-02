/**
 * 来源额度（Q01 模型菜单组头）的判据与文字。文字逐字取自已批准的 N07，只在这里出现一次。
 *
 * 判据只有一处：`effectiveQuota`。提供方给的有效性之外，平台只再补一条按定义成立的失效——
 * 重置时刻已过，旧的剩余就不再属于当前窗口。单纯「过了多久」不作为依据。
 */
import type {
  SourceQuotaSnapshot,
  SourceQuotaState,
} from '../../../platform/host/contracts/source-quota.js';

export interface EffectiveQuota {
  readonly state: SourceQuotaState;
  /** 只在 `state === 'available'` 时有。 */
  readonly remainingPercent?: number | undefined;
  readonly resetsAt?: number | undefined;
  readonly capturedAt?: number | undefined;
}

export function effectiveQuota(snapshot: SourceQuotaSnapshot, now: number): EffectiveQuota {
  const timing = {
    ...(snapshot.resetsAt === undefined ? {} : { resetsAt: snapshot.resetsAt }),
    ...(snapshot.capturedAt === undefined ? {} : { capturedAt: snapshot.capturedAt }),
  };
  if (snapshot.state !== 'available') {
    return { state: snapshot.state, ...timing };
  }
  if (snapshot.remainingPercent === undefined) {
    return { state: 'unavailable', ...timing };
  }
  if (snapshot.resetsAt !== undefined && now >= snapshot.resetsAt) {
    return { state: 'stale', ...timing };
  }
  return { state: 'available', remainingPercent: snapshot.remainingPercent, ...timing };
}

/** N07 */
export function quotaRemainingText(percent: number): string {
  return `周额度剩余 ${String(percent)}%`;
}
