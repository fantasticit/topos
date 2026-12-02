import { Tabs, type TabsProps } from 'antd';
import type { MouseEvent } from 'react';

import styles from './pane-tabs.module.css';

interface PaneTabsProps extends TabsProps {
  readonly showDivider?: boolean;
}

/** 鼠标切换保持外层滚动位置，方向键导航仍交给 antd。 */
function focusTab(event: MouseEvent<HTMLDivElement>) {
  if (event.button !== 0 || !(event.target instanceof Element)) {
    return;
  }
  const tab = event.target.closest<HTMLElement>('[role="tab"]');
  if (tab === null || tab.getAttribute('aria-disabled') === 'true') {
    return;
  }
  event.preventDefault();
  tab.focus({ preventScroll: true });
}

/** 独立页面和设置共用页签，鼠标聚焦不能把页面标题卷出视口。 */
export function PaneTabs({ className, showDivider = true, ...props }: PaneTabsProps) {
  return (
    <div className={styles.frame} onMouseDownCapture={focusTab}>
      <Tabs
        animated={false}
        {...props}
        className={[styles.tabs, className].filter(Boolean).join(' ')}
        data-pane-tabs="true"
        data-pane-divider={String(showDivider)}
      />
    </div>
  );
}
