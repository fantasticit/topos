import type { ComponentProps, ReactNode } from 'react';
import styles from './composer-surface.module.css';

/** 输入内容与工具槽共用边界、圆角和焦点反馈，调用方只装配自己的能力。 */
export function ComposerSurface({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div {...props} className={`${styles.surface} ${className ?? ''}`} data-composer-body="true" />
  );
}

export function ComposerToolbar({
  left,
  right,
  leftClassName = '',
  rightClassName = '',
  className = '',
  ...props
}: ComponentProps<'div'> & {
  left: ReactNode;
  right: ReactNode;
  leftClassName?: string;
  rightClassName?: string;
}) {
  return (
    <div {...props} className={`${styles.toolbar} ${className}`}>
      <div className={`${styles.group} ${styles.left} ${leftClassName}`} data-composer-tools="left">
        {left}
      </div>
      <div
        className={`${styles.group} ${styles.right} ${rightClassName}`}
        data-composer-tools="right"
      >
        {right}
      </div>
    </div>
  );
}
