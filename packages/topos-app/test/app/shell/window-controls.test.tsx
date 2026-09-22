/**
 * **自绘窗控中间那颗，说的必须是窗口此刻的状态。**
 *
 * Windows 的桌面壳关掉了系统标题栏（`decorations: false`），三颗按钮由界面自己画。
 * 最大化之后中间那颗要变成「向下还原」——而改变最大化状态的途径不止点它：双击标题栏、
 * `Win` + `↑`、拖到屏幕顶边吸附、外接显示器插拔重排。所以这里守的是**外力改了状态时
 * 它跟不跟得上**，而不是「点一下翻个身」。
 *
 * macOS 那一侧由系统画红绿灯，这三颗一颗都不该出现——两条分支各钉一遍。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { NativeWindowControls } from '@/app/shell/WindowControls.js';

const DEFAULT_UA = window.navigator.userAgent;
const WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

function pretendShell(userAgent: string, maximized: boolean) {
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
  const state = { maximized };
  (window as unknown as { __TAURI__: unknown }).__TAURI__ = {
    window: {
      getCurrentWindow: () => ({
        minimize: async () => undefined,
        toggleMaximize: async () => undefined,
        close: async () => undefined,
        isMaximized: async () => state.maximized,
        onResized: async () => () => undefined,
      }),
    },
  };
  return state;
}

/** 外力改了状态：系统只会让窗口 resize 一下，不会通知「谁点了什么」。 */
async function systemResizeTo(state: { maximized: boolean }, next: boolean) {
  state.maximized = next;
  await act(async () => {
    window.dispatchEvent(new Event('resize'));
    await Promise.resolve();
  });
}

function toggleControl(): Element | null {
  return document.querySelector('[data-window-control="toggle-maximize"]');
}

afterEach(() => {
  cleanup();
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
  Object.defineProperty(window.navigator, 'userAgent', { value: DEFAULT_UA, configurable: true });
});

describe('自绘窗控只在自己那个平台上出现', () => {
  it('macOS 的壳里一颗都不画——红绿灯归系统', () => {
    pretendShell(MAC_UA, false);

    render(<NativeWindowControls />);

    expect(document.querySelector('[data-native-window-controls]')).toBeNull();
  });

  it('Windows 的壳里画出这三颗', () => {
    pretendShell(WIN_UA, false);

    render(<NativeWindowControls />);

    expect(document.querySelectorAll('[data-window-control]')).toHaveLength(3);
  });
});

describe('中间那颗跟着窗口的最大化状态走', () => {
  it('打开时窗口已经是最大化的，它一上来就是还原态', async () => {
    pretendShell(WIN_UA, true);

    render(<NativeWindowControls />);

    await waitFor(() => {
      expect(toggleControl()?.getAttribute('data-window-state')).toBe('maximized');
    });
  });

  it('没人点它、窗口被系统最大化又还原，它两次都跟上', async () => {
    const state = pretendShell(WIN_UA, false);
    render(<NativeWindowControls />);
    await waitFor(() => {
      expect(toggleControl()?.getAttribute('data-window-state')).toBe('normal');
    });

    await systemResizeTo(state, true);
    await waitFor(() => {
      expect(toggleControl()?.getAttribute('data-window-state')).toBe('maximized');
    });

    await systemResizeTo(state, false);
    await waitFor(() => {
      expect(toggleControl()?.getAttribute('data-window-state')).toBe('normal');
    });
  });

  it('两个状态给的是两个不同的名字，读屏不会只听到一句「最大化或还原」', async () => {
    const state = pretendShell(WIN_UA, false);
    render(<NativeWindowControls />);
    await waitFor(() => {
      expect(toggleControl()?.getAttribute('data-window-state')).toBe('normal');
    });
    const normalLabel = toggleControl()?.getAttribute('aria-label');

    await systemResizeTo(state, true);
    await waitFor(() => {
      expect(toggleControl()?.getAttribute('data-window-state')).toBe('maximized');
    });

    expect(toggleControl()?.getAttribute('aria-label')).not.toBe(normalLabel);
  });
});
