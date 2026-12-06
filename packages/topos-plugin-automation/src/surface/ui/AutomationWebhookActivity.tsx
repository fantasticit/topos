import { useState } from 'react';

import type { WebhookRejectionView, WebhookView } from '../model/webhook-view.js';
import styles from './automation-webhook.module.css';

const REASONS = [
  { reason: 'mismatch', label: '密钥不匹配' },
  { reason: 'missing', label: '缺少密钥' },
] as const;

const stampOf = (at: number): string => new Date(at).toLocaleString('zh-CN', { hour12: false });

function RejectionRow(props: {
  count: number;
  label: string;
  items: readonly WebhookRejectionView[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        className={styles.rejection}
        aria-expanded={open}
        onClick={() => setOpen((one) => !one)}
      >
        <span aria-hidden className={styles.warning}>
          !
        </span>
        <span>
          已拒绝 {props.count} 次调用：{props.label}
        </span>
      </button>
      {open ? (
        <ul className={styles.details}>
          {props.items.map((one) => (
            <li key={`${one.at}:${one.remote}`}>
              {stampOf(one.at)} {one.remote}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** 触发区状态：最近一次调用或空态、按原因累计的拒绝（点开看时间与来源）、停用说明。 */
export function WebhookActivity({ view }: { view: WebhookView }) {
  return (
    <div className={styles.panel} data-automation-webhook-activity>
      <p className={styles.status} data-automation-webhook-last={view.lastCalledAt ?? 'never'}>
        {view.lastCalledAt === null
          ? '尚未收到调用。'
          : `最近一次调用：${stampOf(view.lastCalledAt)}`}
      </p>
      {REASONS.filter((one) => view.rejected[one.reason] > 0).map((one) => (
        <RejectionRow
          key={one.reason}
          count={view.rejected[one.reason]}
          label={one.label}
          items={view.recent.filter((item) => item.reason === one.reason)}
        />
      ))}
      {view.enabled ? null : (
        <p className={styles.hint} data-automation-webhook-disabled>
          任务已停用，收到的调用不会触发运行。
        </p>
      )}
    </div>
  );
}
