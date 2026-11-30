import type { ReactNode } from 'react';
import styles from './task-dialogs.module.css';

/** 弹窗操作区统一对齐与高度，允许表单提交由外层持有。 */
export function DialogFooter({ children }: { readonly children: ReactNode }) {
  return <footer className={styles.footer}>{children}</footer>;
}
