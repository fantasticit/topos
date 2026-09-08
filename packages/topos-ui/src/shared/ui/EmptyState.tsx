import { Inbox } from 'lucide-react';
import type { ReactNode } from 'react';

import { cx } from '../lib/cx.js';
import styles from './empty-state.module.css';

/** 集合级空态：先说明当前状态，再给原因或下一步；不替没有的能力虚构操作。 */
export function EmptyState(props: {
  title: string;
  description?: string | undefined;
  icon?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  className?: string | undefined;
}) {
  return (
    <div
      className={cx(styles.empty, props.compact === true && styles.compact, props.className)}
      data-empty-state="true"
    >
      <span className={styles.icon} data-tone="slate" aria-hidden="true">
        {props.icon ?? <Inbox size={18} />}
      </span>
      <strong>{props.title}</strong>
      {props.description === undefined ? null : <p>{props.description}</p>}
      {props.action === undefined ? null : <div className={styles.action}>{props.action}</div>}
    </div>
  );
}
