/**
 * 窗口外框：**红绿灯占掉的那一块，和滚动条归谁画**。
 *
 * 两条判断都只有一个正确来源——`titleBarStyle: "Overlay"` 是**只在 macOS 上生效**
 * 的配置（`tauri-runtime-wry` 里那个 `match` 在别的平台整个不编译），所以：
 *
 *  - 不在 Tauri 里跑（Vite 开发页、gallery）**没有红绿灯**，留白等于顶部白空一条；
 *  - Windows 的 Tauri 窗口由工作栏自绘窗控，不留红绿灯安全区；
 *  - Linux 的 Tauri 窗口仍由系统画标题栏，同样不留白。
 *
 * 滚动条相反：macOS 的 WKWebView 默认就是 overlay 式（不占布局、静止时收起），
 * 自己再画一套只会把原生的那套顶掉；Chromium（Windows 的 WebView2）默认那条灰色
 * 宽滚动条才是用户说的"很明显的 web 样式"。所以**判据按平台分叉，不是一刀切**。
 */
import { describe, expect, it } from 'vitest';

import {
  COLLAPSED_SIDEBAR_PX,
  TITLEBAR_HEIGHT_PX,
  TITLEBAR_HEIGHT_MACOS_PX,
  TITLEBAR_HEIGHT_WINDOWS_PX,
  TITLEBAR_TOOLS_START_MACOS_PX,
  TITLEBAR_TOOLS_START_PX,
  TRAFFIC_LIGHT_INSET_PX,
  applyWindowChrome,
  detectPlatform,
  isTauriRuntime,
  resolveWindowChrome,
} from '@/platform/desktop/window-chrome.js';

const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const LINUX_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

describe('认得出跑在哪个平台', () => {
  it('三个桌面平台各自认得出来，认不出的不冒充', () => {
    expect([MAC_UA, WIN_UA, LINUX_UA, 'Mozilla/5.0 (jsdom)'].map(detectPlatform)).toEqual([
      'macos',
      'windows',
      'linux',
      'unknown',
    ]);
  });
});

describe('认得出在不在 Tauri 壳里', () => {
  it('两个注入点任意一个在场就算，都不在就不算', () => {
    const invoke = async () => undefined;
    expect([
      isTauriRuntime({}),
      isTauriRuntime({ __TAURI__: { core: { invoke } } }),
      isTauriRuntime({ __TAURI_INTERNALS__: { invoke } }),
    ]).toEqual([false, true, true]);
  });
});

describe('顶部为红绿灯让出的安全区', () => {
  it('macOS 的壳里才让，且让出的正是红绿灯那一档高度', () => {
    const chrome = resolveWindowChrome({ userAgent: MAC_UA, inTauri: true });

    expect([chrome.platform, chrome.overlayTitlebar, chrome.insetPx]).toEqual([
      'macos',
      true,
      TRAFFIC_LIGHT_INSET_PX,
    ]);
    expect(TRAFFIC_LIGHT_INSET_PX).toBeGreaterThan(20);
  });

  it('浏览器里开发不让——那里根本没有红绿灯，让出来就是顶部白空一条', () => {
    const chrome = resolveWindowChrome({ userAgent: MAC_UA, inTauri: false });

    expect([chrome.overlayTitlebar, chrome.insetPx]).toEqual([false, 0]);
  });

  it('Windows 的壳由内容接管但不留红绿灯安全区，Linux 仍交给系统', () => {
    const win = resolveWindowChrome({ userAgent: WIN_UA, inTauri: true });
    const linux = resolveWindowChrome({ userAgent: LINUX_UA, inTauri: true });

    expect([
      win.overlayTitlebar,
      win.customWindowControls,
      win.insetPx,
      linux.overlayTitlebar,
      linux.customWindowControls,
      linux.insetPx,
    ]).toEqual([true, true, 0, false, false, 0]);
  });
});

describe('滚动条归谁画', () => {
  it('macOS 上交还给系统——WKWebView 的那套本来就是 overlay 式', () => {
    expect([
      resolveWindowChrome({ userAgent: MAC_UA, inTauri: true }).nativeScrollbar,
      resolveWindowChrome({ userAgent: MAC_UA, inTauri: false }).nativeScrollbar,
    ]).toEqual([true, true]);
  });

  it('Windows / Linux 上自己画——默认那条灰色宽滚动条正是用户说的 web 味', () => {
    expect([
      resolveWindowChrome({ userAgent: WIN_UA, inTauri: true }).nativeScrollbar,
      resolveWindowChrome({ userAgent: LINUX_UA, inTauri: true }).nativeScrollbar,
    ]).toEqual([false, false]);
  });
});

describe('把结论写到根节点上', () => {
  it('样式表要的三个开关与那个长度全都落下去', () => {
    const root = document.createElement('html');

    applyWindowChrome(root, resolveWindowChrome({ userAgent: MAC_UA, inTauri: true }));

    expect([root.dataset.platform, root.dataset.titlebar, root.dataset.scrollbar]).toEqual([
      'macos',
      'overlay',
      'native',
    ]);
    expect(root.style.getPropertyValue('--titlebar-inset')).toBe(`${TRAFFIC_LIGHT_INSET_PX}px`);
  });

  it('Windows 由内容接管标题栏但安全区归零，滚动条转成自绘', () => {
    const root = document.createElement('html');

    applyWindowChrome(root, resolveWindowChrome({ userAgent: WIN_UA, inTauri: true }));

    expect([root.dataset.platform, root.dataset.titlebar, root.dataset.scrollbar]).toEqual([
      'windows',
      'overlay',
      'styled',
    ]);
    expect(root.style.getPropertyValue('--titlebar-inset')).toBe('0px');
  });
});

/* 红绿灯安全区归整窗标题栏，侧栏宽度不再按平台分叉。 */
describe('标题栏与收起态侧栏的几何', () => {
  it('macOS / Windows 的标题栏各用自己的高度和左侧工具起点', () => {
    const mac = resolveWindowChrome({ userAgent: MAC_UA, inTauri: true });
    const win = resolveWindowChrome({ userAgent: WIN_UA, inTauri: true });
    const linux = resolveWindowChrome({ userAgent: LINUX_UA, inTauri: true });

    expect([mac.titlebarHeightPx, mac.titlebarToolsStartPx]).toEqual([
      TITLEBAR_HEIGHT_MACOS_PX,
      TITLEBAR_TOOLS_START_MACOS_PX,
    ]);
    expect([win.titlebarHeightPx, win.titlebarToolsStartPx]).toEqual([
      TITLEBAR_HEIGHT_WINDOWS_PX,
      TITLEBAR_TOOLS_START_PX,
    ]);
    expect(TITLEBAR_HEIGHT_WINDOWS_PX).toBe(42);
    expect(TITLEBAR_HEIGHT_PX).toBe(54);
    expect(linux.titlebarHeightPx).toBe(54);
    expect([mac.collapsedSidebarPx, win.collapsedSidebarPx, linux.collapsedSidebarPx]).toEqual([
      COLLAPSED_SIDEBAR_PX,
      COLLAPSED_SIDEBAR_PX,
      COLLAPSED_SIDEBAR_PX,
    ]);
  });

  it('浏览器里开发不跟着变——那里没有红绿灯，没有要盖的东西', () => {
    const chrome = resolveWindowChrome({ userAgent: MAC_UA, inTauri: false });

    expect(chrome.collapsedSidebarPx).toBe(COLLAPSED_SIDEBAR_PX);
  });

  it('宽度也落到根节点上，紧凑视口那条内边距读的是同一个数', () => {
    const root = document.createElement('html');

    applyWindowChrome(root, resolveWindowChrome({ userAgent: MAC_UA, inTauri: true }));

    expect(root.style.getPropertyValue('--sidebar-collapsed-w')).toBe(`${COLLAPSED_SIDEBAR_PX}px`);
    expect(root.style.getPropertyValue('--shell-titlebar-height')).toBe(
      `${TITLEBAR_HEIGHT_MACOS_PX}px`,
    );
    expect(root.style.getPropertyValue('--shell-titlebar-tools-start')).toBe(
      `${TITLEBAR_TOOLS_START_MACOS_PX}px`,
    );
  });
});
