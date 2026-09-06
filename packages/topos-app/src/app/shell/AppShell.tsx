import styles from '@/shared/ui/layout.module.css';
import { Button, Layout } from 'antd';
import type { ReactNode } from 'react';
/** 窗口布局只消费显示状态与插槽，功能数据由应用组合。 */
export interface AppShellProps {
  readonly scheme: 'light' | 'dark';
  readonly connected: boolean;
  readonly sidebarCollapsed: boolean;
  readonly compactViewport: boolean;
  readonly compactSidebarOpen: boolean;
  readonly onDismissSidebar: () => void;
  readonly sidebar: ReactNode;
  readonly children: ReactNode;
  readonly overlays: ReactNode;
}
export function AppShell(props: AppShellProps) {
  return (
    <div
      className={styles.root}
      data-shell="true"
      data-scheme={props.scheme}
      data-host={props.connected ? 'up' : 'down'}
    >
      <Layout hasSider className={styles.frame}>
        <Layout.Sider
          className={styles.responsiveSider}
          data-compact-viewport={String(props.compactViewport)}
          data-compact-sidebar-open={String(props.compactSidebarOpen)}
          width={252}
          collapsedWidth={68}
          collapsed={props.sidebarCollapsed}
          trigger={null}
        >
          {props.sidebar}
        </Layout.Sider>
        {props.compactViewport && props.compactSidebarOpen ? (
          <Button
            type="text"
            htmlType="button"
            className={styles.compactScrim ?? ''}
            aria-label="关闭侧边栏"
            onClick={props.onDismissSidebar}
          />
        ) : null}
        <Layout>{props.children}</Layout>
      </Layout>
      {props.overlays}
    </div>
  );
}
