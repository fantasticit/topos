/**
 * 来源额度（Q01 模型菜单组头）的判据与文字。文字逐字取自已批准的 N07、N09、N11–N13（N11、N13 为
 * 2026-12-05 重新批准的措辞），只在这里出现一次。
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

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * N09「{duration}后重置」。只在菜单打开那一刻算一次：不到 1 小时按分钟向上取整，不到 1 天按小时、
 * 否则按天四舍五入，至少为 1。已到或已过重置时刻不出这一句（判据那边已判为尚未更新）。
 */
export function quotaResetText(remainingMs: number): string | undefined {
  if (remainingMs <= 0) {
    return undefined;
  }
  if (remainingMs < HOUR) {
    return `${String(Math.max(1, Math.ceil(remainingMs / MINUTE)))} 分钟后重置`;
  }
  if (remainingMs < DAY) {
    return `${String(Math.max(1, Math.round(remainingMs / HOUR)))} 小时后重置`;
  }
  return `${String(Math.max(1, Math.round(remainingMs / DAY)))} 天后重置`;
}

/** N11 / N12 / N13：非有效态各一句，不画条、不加图形。 */
const QUOTA_STATE_TEXT: Readonly<Record<Exclude<SourceQuotaState, 'available'>, string>> = {
  unavailable: '暂时无法读取额度',
  stale: '额度尚未更新',
  'not-subscription': '当前登录方式不提供订阅额度',
};

export function quotaStateText(state: Exclude<SourceQuotaState, 'available'>): string {
  return QUOTA_STATE_TEXT[state];
}
