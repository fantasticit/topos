import { Inbox as Tray } from '../../icons.js';
import type { ReactNode } from 'react';

import { cx } from '../lib/cx.js';
import styles from './empty-state.module.css';

/** 集合级空态：先说明当前状态，再给原因或下一步；不替没有的能力虚构操作。 */
export function EmptyState(props: {
  title: string;
  description?: string | undefined;
  icon?: ReactNode;
  icons?: readonly ReactNode[] | undefined;
  action?: ReactNode;
  compact?: boolean;
  className?: string | undefined;
}) {
  return (
    <div
      className={cx(styles.empty, props.compact === true && styles.compact, props.className)}
      data-empty-state="true"
      data-illustrated={props.icons !== undefined}
      /*
       * 空态是「详情」那一态里最需要动一下的一种：它往往紧跟在一次加载之后出现，
       * 硬切会让人分不清「加载完了，确实没有」与「界面卡住了」。
       * 动画本身由 `ui-material.css` 的 `[data-enter]` 给。
       */
      data-enter="true"
    >
      {props.icons === undefined ? (
        <span className={styles.icon} data-tone="slate" aria-hidden="true">
          {props.icon ?? <Tray size={18} />}
        </span>
      ) : (
        <div className={styles.iconRow} aria-hidden="true">
          {props.icons.map((icon, index) => (
            <span key={index} className={styles.iconTile}>
              {icon}
            </span>
          ))}
        </div>
      )}
      <strong>{props.title}</strong>
      {props.description === undefined ? null : <p>{props.description}</p>}
      {props.action === undefined ? null : <div className={styles.action}>{props.action}</div>}
    </div>
  );
}
