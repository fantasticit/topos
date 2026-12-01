/**
 * Q01：模型菜单来源组头右侧的「周额度剩余 {percent}%」与额度条。
 *
 * 只在有效快照时出现（approval Q01）；其余状态与没有快照一样什么都不摆——替代文字只在
 * 底部摘要与详情里出现，组头不重复。
 */
import { quotaRemainingText, type EffectiveQuota } from '../model/source-quota.js';
import styles from './source-quota.module.css';

/** 额度条只是数字的图形重复，对读屏隐藏；数字本身在相邻文字里。 */
export function QuotaBar(props: { readonly percent: number }) {
  return (
    <span className={styles.bar} data-quota-bar aria-hidden="true">
      <span className={styles.barFill} style={{ width: `${String(props.percent)}%` }} />
    </span>
  );
}

export function SourceQuotaMeter(props: { readonly quota: EffectiveQuota | undefined }) {
  const percent = props.quota?.state === 'available' ? props.quota.remainingPercent : undefined;
  if (percent === undefined) {
    return null;
  }
  return (
    <span className={styles.meter} data-source-quota data-quota-state="available">
      <span className={styles.meterText} data-quota-percent={percent}>
        {quotaRemainingText(percent)}
      </span>
      <QuotaBar percent={percent} />
    </span>
  );
}
