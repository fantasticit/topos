/**
 * Q01：模型菜单来源组头右侧的额度。
 *
 * - 有效：「周额度剩余 {percent}%」（N07），有重置时刻时同一行接「 · {duration}后重置」（N09），下方额度条；
 * - 读不到 / 尚未更新 / 非订阅：各一句（N11 / N12 / N13），不画条、不加图形与色块，状态由文字区分；
 * - 没有快照：什么都不摆。
 *
 * 状态只取判据 `effectiveQuota` 的输出，这里不再另判。
 */
import {
  quotaRemainingText,
  quotaResetText,
  quotaStateText,
  type EffectiveQuota,
} from '../model/source-quota.js';
import styles from './source-quota.module.css';

/** 额度条只是数字的图形重复，对读屏隐藏；数字本身在相邻文字里。 */
export function QuotaBar(props: { readonly percent: number }) {
  return (
    <span className={styles.bar} data-quota-bar aria-hidden="true">
      <span className={styles.barFill} style={{ width: `${String(props.percent)}%` }} />
    </span>
  );
}

export function SourceQuotaMeter(props: {
  readonly quota: EffectiveQuota | undefined;
  /** 菜单打开时刻；重置时长只按它算一次。 */
  readonly now: number;
}) {
  const { quota } = props;
  if (quota === undefined) {
    return null;
  }
  if (quota.state !== 'available' || quota.remainingPercent === undefined) {
    const state = quota.state === 'available' ? 'unavailable' : quota.state;
    return (
      <span className={styles.meter} data-source-quota data-quota-state={state}>
        <span className={styles.meterText}>{quotaStateText(state)}</span>
      </span>
    );
  }
  const percent = quota.remainingPercent;
  const reset =
    quota.resetsAt === undefined ? undefined : quotaResetText(quota.resetsAt - props.now);
  return (
    <span className={styles.meter} data-source-quota data-quota-state="available">
      <span
        className={styles.meterText}
        data-quota-percent={percent}
        data-quota-reset={reset === undefined ? undefined : 'true'}
      >
        {reset === undefined
          ? quotaRemainingText(percent)
          : `${quotaRemainingText(percent)} · ${reset}`}
      </span>
      <QuotaBar percent={percent} />
    </span>
  );
}
