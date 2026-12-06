import { useModalViewport } from './use-modal-viewport.js';
import { useShellContributions } from './shell-contributions.js';
import { HostConnectionBanner } from './HostConnectionBanner.js';
import styles from '@/shared/ui/layout.module.css';
import { Layout } from 'antd';
import { Button } from '@topos/ui/controls.js';
import type { ReactNode } from 'react';

export { ShellTitlebarTools } from '@/app/shell/ShellTitlebarTools.js';

import {
  isTauriRuntime,
  resolveWindowChrome,
  type TauriGlobals,
} from '@/platform/desktop/window-chrome.js';

/**
 * 展开态侧栏的宽度。
 *
 * **它有第二个消费者，而且不在 React 里**：壁纸的左侧安全区要把焦点让到侧栏右边
 * （`tokens.css` 的 `--sidebar-w`），而那条 `calc()` 引用的必须是同一个数。两处各写
 * 一个字面量的话，改宽侧栏之后焦点仍按旧宽度让，屏幕上没有任何一处报错——
 * `test/shared/theme/hero-composition.test.ts` 钉着两者相等。
 */
export const SIDEBAR_WIDTH = 260;
/** 窗口布局只消费显示状态与插槽，功能数据由应用组合。 */
export interface AppShellProps {
  readonly scheme: 'light' | 'dark';
  readonly connected: boolean;
  readonly settingsOpen?: boolean;
  readonly sidebarCollapsed: boolean;
  readonly compactViewport: boolean;
  readonly compactSidebarOpen: boolean;
  readonly onDismissSidebar: () => void;
  readonly titlebarTools?: ReactNode;
  readonly sidebar: ReactNode;
  readonly children: ReactNode;
  readonly overlays: ReactNode;
}
export function AppShell(props: AppShellProps) {
  useModalViewport();
  const contributions = useShellContributions();
  /* Sider 收的是数值 prop；关闭态由 WindowChrome 统一给出零宽。 */
  const chrome = resolveWindowChrome({
    userAgent: window.navigator.userAgent,
    inTauri: isTauriRuntime(window as unknown as TauriGlobals),
  });
  return (
    <div
      className={styles.root}
      data-shell="true"
      data-scheme={props.scheme}
      data-host={props.connected ? 'up' : 'down'}
      data-sidebar-collapsed={String(props.sidebarCollapsed)}
      data-compact-viewport={String(props.compactViewport)}
    >
      <div
        className={styles.shellTitlebar}
        data-shell-titlebar="true"
        data-tauri-drag-region
        inert={props.settingsOpen === true}
      >
        {props.titlebarTools}
        {props.settingsOpen ? null : contributions.titlebar}
      </div>
      <Layout
        hasSider
        className={styles.frame}
        hidden={props.settingsOpen === true}
        aria-hidden={props.settingsOpen === true}
        inert={props.settingsOpen === true}
        style={props.settingsOpen ? { display: 'none' } : undefined}
      >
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
          width={SIDEBAR_WIDTH}
          collapsedWidth={chrome.collapsedSidebarPx}
          collapsed={props.sidebarCollapsed}
          trigger={null}
        >
          {props.sidebarCollapsed ? null : props.sidebar}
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
        <Layout
          data-modal-anchor={
            !props.sidebarCollapsed && !props.compactViewport ? 'content' : undefined
          }
        >
          <HostConnectionBanner />
          {props.children}
        </Layout>
      </Layout>
      {props.overlays}
    </div>
  );
}
