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
          /*
           * **收起态由我们自己标，不去读 antd 的内部类名。**
           *
           * 分隔线要在收起时让开窗口控件那一行（`layout.module.css`）。判据一度写成
           * `.ant-layout-sider-collapsed`——那是 antd 在 `Sider.js` 里拼的内部类名，
           * 它换一次前缀或改一次命名，红绿灯下那条竖线就原样回来，**而样式表读文本的
           * 那两份用例仍然全绿**。正是这一支反复栽的那个形态。
           */
          data-collapsed={String(props.sidebarCollapsed)}
          width={236}
          collapsedWidth={64}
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
