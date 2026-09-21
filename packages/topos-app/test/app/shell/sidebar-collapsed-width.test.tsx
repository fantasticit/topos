/**
 * **收起态侧栏在 macOS 上必须盖得住整组红绿灯，别的平台一个像素都不跟着变。**
 *
 * 用户报「macOS 上把侧边栏收起后，三颗按钮几乎顶满」。判据落在**真渲染出来的那条
 * 侧栏的宽度**上，不落在常量上——`Layout.Sider` 的宽度是 antd 写成行内样式的，
 * 常量改对了而 prop 没接上，屏幕上一点变化都没有，而只读常量的用例照样全绿。
 * 这一支栽过的正是这个形态（`rules/tdd-workflow.md` 的 Wire 阶段）。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AppShell } from '@/app/shell/AppShell.js';
import {
  COLLAPSED_SIDEBAR_MACOS_PX,
  COLLAPSED_SIDEBAR_PX,
  TRAFFIC_LIGHT_GROUP_RIGHT_PX,
} from '@/platform/desktop/window-chrome.js';

const DEFAULT_UA = window.navigator.userAgent;
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

function asPlatform(userAgent: string, inTauri: boolean): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
  if (inTauri) {
    (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'] = {
      invoke: async () => undefined,
    };
  } else {
    delete (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'];
  }
}

/** antd 把 `Sider` 的宽度写成行内样式，所以这里读的就是屏幕上那个数。 */
function collapsedWidthPx(): number {
  const sider = document.querySelector('.ant-layout-sider');
  if (sider === null) {
    throw new Error('没渲染出侧栏');
  }
  return Number.parseFloat((sider as HTMLElement).style.width);
}

function renderCollapsed(): void {
  render(
    <AppShell
      scheme="light"
      connected={true}
      sidebarCollapsed={true}
      compactViewport={false}
      compactSidebarOpen={false}
      onDismissSidebar={() => undefined}
      sidebar={<div data-test-sidebar="true" />}
      overlays={null}
    >
      <div />
    </AppShell>,
  );
}

afterEach(() => {
  cleanup();
  asPlatform(DEFAULT_UA, false);
});

describe('收起态侧栏的宽度', () => {
  it('macOS 的壳里比整组红绿灯更宽', () => {
    asPlatform(MAC_UA, true);
    renderCollapsed();

    expect(collapsedWidthPx()).toBe(COLLAPSED_SIDEBAR_MACOS_PX);
    expect(collapsedWidthPx()).toBeGreaterThan(TRAFFIC_LIGHT_GROUP_RIGHT_PX);
  });

  it('Windows 的壳不跟着变——那里的窗控不在左上角，没有要盖的东西', () => {
    asPlatform(WIN_UA, true);
    renderCollapsed();

    expect(collapsedWidthPx()).toBe(COLLAPSED_SIDEBAR_PX);
  });

  it('浏览器里开发不跟着变，哪怕跑在 macOS 上', () => {
    asPlatform(MAC_UA, false);
    renderCollapsed();

    expect(collapsedWidthPx()).toBe(COLLAPSED_SIDEBAR_PX);
  });
});
