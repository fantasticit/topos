import styles from '@/shared/ui/layout.module.css';
import { Button, Layout } from 'antd';
import type { ReactNode } from 'react';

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
export const SIDEBAR_WIDTH = 236;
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

/** 默认主题的玻璃采样底；用户壁纸存在或透明度关闭时由样式层移出合成。 */
function GlassSubstrate() {
  return (
    <div className={styles.glassSubstrate} data-glass-substrate="true" aria-hidden="true">
      <svg viewBox="0 0 1440 900" preserveAspectRatio="none">
        <path d="M-80 132 C210 18 338 268 610 152 S1014 -8 1520 164" />
        <path d="M-90 174 C184 62 364 304 638 194 S1054 28 1528 204" />
        <path data-focus="true" d="M-110 222 C156 104 392 346 676 236 S1102 72 1540 244" />
        <path d="M-120 278 C132 148 418 390 708 286 S1140 124 1554 296" />
        <path d="M-124 404 C162 276 430 556 742 418 S1162 246 1564 424" />
        <path data-focus="true" d="M-126 462 C190 326 458 608 778 468 S1192 302 1566 480" />
        <path d="M-124 520 C218 382 486 656 812 520 S1218 360 1562 536" />
        <path data-focus="true" d="M-110 546 C240 506 520 578 820 538 S1220 504 1548 552" />
        <path d="M-104 590 C252 552 532 620 836 582 S1232 548 1544 596" />
        <path d="M-120 654 C212 510 420 770 718 628 S1138 458 1558 638" />
        <path data-focus="true" d="M-122 706 C238 556 448 816 756 674 S1168 512 1556 692" />
        <path d="M-118 758 C266 608 476 860 792 724 S1196 570 1550 746" />
      </svg>
    </div>
  );
}

export function AppShell(props: AppShellProps) {
  /*
   * **收起态宽度按平台走**：macOS 把标题栏铺进了内容，红绿灯就浮在这条栏上，
   * 收起后必须盖得住整组按钮；Windows / Linux 的窗控不在左上角，没有要盖的东西。
   *
   * 在这里就地解析，与 `AppWorkbar` / `WindowControls` 同一个做法——平台在一个进程
   * 的生命周期内不会变，而 `Sider` 收的是一个数，`--titlebar-inset` 那种 CSS 变量的
   * 路子在这儿走不通。
   */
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
    >
      <GlassSubstrate />
      <Layout hasSider className={styles.frame}>
        <Layout.Sider
          className={styles.responsiveSider}
          data-glass-surface="navigation"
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
        <Layout data-glass-surface="workspace">{props.children}</Layout>
      </Layout>
      {props.overlays}
    </div>
  );
}
