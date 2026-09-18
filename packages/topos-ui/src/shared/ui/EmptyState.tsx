import { Tray } from '@phosphor-icons/react';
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
      /*
       * 空态是「详情」那一态里最需要动一下的一种：它往往紧跟在一次加载之后出现，
       * 硬切会让人分不清「加载完了，确实没有」与「界面卡住了」。
       * 动画本身由 `ui-material.css` 的 `[data-enter]` 给。
       */
      data-enter="true"
    >
      <span className={styles.icon} data-tone="slate" aria-hidden="true">
        {props.icon ?? <Tray size={18} />}
      </span>
      <strong>{props.title}</strong>
      {props.description === undefined ? null : <p>{props.description}</p>}
      {props.action === undefined ? null : <div className={styles.action}>{props.action}</div>}
    </div>
  );
}
