import { Tabs, type TabsProps } from 'antd';

import styles from './pane-tabs.module.css';

interface PaneTabsProps extends TabsProps {
  readonly showDivider?: boolean;
}

/** 独立页面的页签导航。由页面决定是否显示整行细线。 */
export function PaneTabs({ className, showDivider = true, ...props }: PaneTabsProps) {
  return (
    <Tabs
      {...props}
      className={[styles.tabs, className].filter(Boolean).join(' ')}
      data-pane-tabs="true"
      data-pane-divider={String(showDivider)}
    />
  );
}
