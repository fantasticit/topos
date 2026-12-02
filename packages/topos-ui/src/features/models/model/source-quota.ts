/**
 * 来源额度（Q01 / Q02）的判据与文字。文字逐字取自已批准的 N07–N12，只在这里出现一次。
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

/** N08 */
export const QUOTA_TITLE = '订阅额度';

/** N07 */
export function quotaRemainingText(percent: number): string {
  return `周额度剩余 ${String(percent)}%`;
}

/**
 * Q02 底部摘要摆不摆：只摆有数字（有效）或旧数字已过期（尚未更新）的来源。暂不可用与当前登录
 * 不提供订阅额度时不摆——与 Q01 组头一样，没有可读的数字就什么都不摆（2026-12-02 收尾修正）。
 */
export function quotaShownInSummary(quota: EffectiveQuota): boolean {
  return quota.state === 'available' || quota.state === 'stale';
}

/** N12：替代百分比，不显示 0%。 */
export const QUOTA_STALE_TEXT = '额度尚未更新';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** N09：「{duration}后重置」，时长取最大的整单位，不足一分钟按一分钟。 */
export function quotaResetText(resetsAt: number, now: number): string {
  const left = Math.max(0, resetsAt - now);
  let duration = `${String(Math.max(1, Math.floor(left / MINUTE)))}分钟`;
  if (left >= DAY) {
    duration = `${String(Math.floor(left / DAY))}天`;
  } else if (left >= HOUR) {
    duration = `${String(Math.floor(left / HOUR))}小时`;
  }
  return `${duration}后重置`;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** N10：「更新于 {time}」，当天只给时分，否则带月日。 */
export function quotaCapturedText(capturedAt: number, now: number): string {
  const at = new Date(capturedAt);
  const today = new Date(now);
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const sameDay =
    at.getFullYear() === today.getFullYear() &&
    at.getMonth() === today.getMonth() &&
    at.getDate() === today.getDate();
  return `更新于 ${sameDay ? clock : `${String(at.getMonth() + 1)}月${String(at.getDate())}日 ${clock}`}`;
}
