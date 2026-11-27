import type { ReactNode, Ref } from 'react';
import styles from './page-toolbar.module.css';

export interface PageToolbarProps {
  readonly ref?: Ref<HTMLDivElement>;
  readonly search?: ReactNode;
  readonly secondary?: ReactNode;
  /** 页头只提供一个主操作；其余动作放入 secondary。 */
  readonly primary?: ReactNode;
  /** 兼容既有操作入口，新调用方优先使用分层槽。 */
  readonly children?: ReactNode;
  readonly className?: string | undefined;
}

/** 搜索在前，次操作居中，主操作固定在最右；窄窗按同一顺序换行。 */
export function PageToolbar({
  ref,
  search,
  secondary,
  primary,
  children,
  className,
}: PageToolbarProps) {
  return (
    <div
      ref={ref}
      className={[styles.toolbar, className].filter(Boolean).join(' ')}
      data-page-toolbar
    >
      {search === undefined ? null : <div className={styles.search}>{search}</div>}
      {secondary}
      {children}
      {primary === undefined ? null : <div className={styles.primary}>{primary}</div>}
    </div>
  );
}
