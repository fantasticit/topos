import { Tabs, type TabsProps } from 'antd';

import styles from './pane-tabs.module.css';

/** 独立页面的页签导航；整行边界由这一处统一处理。 */
export function PaneTabs({ className, ...props }: TabsProps) {
  return (
    <Tabs
      {...props}
      data-pane-tabs="true"
      className={[styles.tabs, className].filter(Boolean).join(' ')}
    />
  );
}
