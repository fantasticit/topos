import type { ReactNode } from 'react';
import { cx } from '@/shared/lib/cx.js';
import styles from '@/shared/ui/layout.module.css';

export function ManagementArea(props: {
  readonly visible: boolean;
  readonly workbench: boolean;
  readonly paneRef: (node: HTMLDivElement | null) => void;
  readonly error: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cx(styles.body, props.workbench ? styles.bodyWorkbench : undefined)}
      data-scroll-pane="true"
      hidden={!props.visible}
      ref={props.visible ? props.paneRef : undefined}
    >
      {props.error}
      {props.children}
    </div>
  );
}
