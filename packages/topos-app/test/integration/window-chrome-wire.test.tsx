/**
 * 接线：**沉浸式标题栏的安全区必须真的挂到产线的根节点上**。
 *
 * 纯函数算得再对，没人调用就等于没有——这个仓库有过一次前科（`orphanJobsOf`
 * 有实现、有用例、有导出，全仓零调用者）。所以这里从 `App` 渲染出发，判据落在
 * `document.documentElement` 上：样式表认的正是那几个属性。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { TRAFFIC_LIGHT_INSET_PX } from '@/platform/desktop/window-chrome.js';

const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

/** 冒充一次「跑在某个平台的 Tauri 壳里」。 */
function pretend(userAgent: string, inTauri: boolean): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
  if (inTauri) {
    window.__TAURI_INTERNALS__ = { invoke: async () => undefined };
  } else {
    delete window.__TAURI_INTERNALS__;
  }
}

afterEach(() => {
  cleanup();
  delete window.__TAURI_INTERNALS__;
  const root = document.documentElement;
  root.removeAttribute('data-platform');
  root.removeAttribute('data-titlebar');
  root.removeAttribute('data-scrollbar');
  root.style.removeProperty('--titlebar-inset');
});

describe('窗口外框接到产线', () => {
  it('macOS 的壳里：根节点标着接管标题栏，安全区是红绿灯那一档', () => {
    pretend(MAC_UA, true);

    render(<App />);

    const root = document.documentElement;
    expect([root.dataset.platform, root.dataset.titlebar, root.dataset.scrollbar]).toEqual([
      'macos',
      'overlay',
      'native',
    ]);
    expect(root.style.getPropertyValue('--titlebar-inset')).toBe(`${TRAFFIC_LIGHT_INSET_PX}px`);
  });

  it('Windows 的壳里：工作栏接管标题栏，安全区归零，滚动条转自绘', () => {
    pretend(WIN_UA, true);

    render(<App />);

    const root = document.documentElement;
    expect([root.dataset.titlebar, root.dataset.scrollbar]).toEqual(['overlay', 'styled']);
    expect(root.style.getPropertyValue('--titlebar-inset')).toBe('0px');
  });

  it('浏览器里开发（没有壳）不留安全区——那里根本没有红绿灯', () => {
    pretend(MAC_UA, false);

    render(<App />);

    expect(document.documentElement.dataset.titlebar).toBe('system');
    expect(document.documentElement.style.getPropertyValue('--titlebar-inset')).toBe('0px');
  });
});

describe('工作栏是可拖拽区', () => {
  it('标题栏透明之后，系统那条拖拽带没了——工作栏本身必须能拖动窗口', () => {
    pretend(MAC_UA, true);

    render(<App />);

    const bar = document.querySelector('[data-workbar]');
    expect(bar?.hasAttribute('data-tauri-drag-region')).toBe(true);
  });
});
