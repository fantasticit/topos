/**
 * 沉浸式工作栏承载当前位置、连接异常与当前会话，不复制输入卡中的模型信息。
 * “沉浸式”的结构契约是标题直接落在透明拖拽带上，不再包进独立卡片表面。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AppWorkbar } from '@/AppWorkbar.js';

const DEFAULT_UA = window.navigator.userAgent;
const WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36';

afterEach(() => {
  cleanup();
  delete window.__TAURI_INTERNALS__;
  Object.defineProperty(window.navigator, 'userAgent', {
    value: DEFAULT_UA,
    configurable: true,
  });
});

describe('沉浸式工作栏说得出当前状态', () => {
  it('标题直接落在顶部拖拽带，不再包进独立卡片表面', () => {
    render(<AppWorkbar route="transcript" connected={true} />);
    const workbar = screen.getByTestId('workbar');
    const content = workbar.querySelector('[data-workbar-content]');

    expect(workbar.getAttribute('data-workbar')).toBe('immersive');
    expect(workbar.hasAttribute('data-tauri-drag-region')).toBe(true);
    expect(content?.hasAttribute('data-tauri-drag-region')).toBe(true);
    expect(content?.parentElement).toBe(workbar);
    expect(workbar.querySelector('[data-workbar-surface]')).toBeNull();
  });

  it('连上与没连上是两个可分辨的状态', () => {
    render(<AppWorkbar route="transcript" connected={true} />);
    expect(screen.getByTestId('workbar').getAttribute('data-connected')).toBe('true');

    cleanup();
    render(<AppWorkbar route="transcript" connected={false} />);
    expect(screen.getByTestId('workbar').getAttribute('data-connected')).toBe('false');
  });

  it('不重复呈现模型信息', () => {
    render(<AppWorkbar route="transcript" connected={true} />);

    expect(document.querySelector('[data-workbar-model]')).toBeNull();
    expect(document.querySelector('[data-testid="workbar-model"]')).toBeNull();
  });

  it('对话页中间写出会话标题与标识', () => {
    render(<AppWorkbar route="transcript" connected={true} threadId="s1" threadTitle="第一问" />);

    const content = document.querySelector('[data-workbar-content]');
    const thread = content?.querySelector('[data-workbar-thread]');
    expect(thread?.getAttribute('data-session-id')).toBe('s1');
    expect(thread?.getAttribute('data-thread-title')).toBe('第一问');
  });

  it('没有对话时不占一块空标题', () => {
    render(<AppWorkbar route="library" connected={true} />);

    expect(document.querySelector('[data-workbar-thread]')).toBeNull();
  });

  it('对话页不写路由标题，其它页才标当前所在位置', () => {
    render(<AppWorkbar route="transcript" connected={true} />);
    expect(document.querySelector('[data-testid="workbar-title"]')).toBeNull();

    for (const route of ['launchpad', 'library', 'connectors'] as const) {
      cleanup();
      render(<AppWorkbar route={route} connected={true} />);
      expect(screen.getByTestId('workbar-title').getAttribute('data-workbar-route')).toBe(route);
    }
  });
});

describe('只呈现有真实能力的信息', () => {
  it('工作栏里没有占位按钮', () => {
    render(<AppWorkbar route="transcript" connected={true} />);

    expect(screen.getByTestId('workbar').querySelectorAll('button')).toHaveLength(0);
  });

  it('Windows 壳里呈现三颗原生窗口控制按钮并把点击接到壳', async () => {
    const calls: [string, unknown][] = [];
    Object.defineProperty(window.navigator, 'userAgent', { value: WIN_UA, configurable: true });
    const globals = window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: (command: string, args?: unknown) => Promise<unknown>;
      };
    };
    globals.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => void calls.push([command, args]),
    };

    render(<AppWorkbar route="transcript" connected={true} />);

    const controls = Array.from(document.querySelectorAll<HTMLElement>('[data-window-control]'));
    const actions = controls.map((button) => button.getAttribute('data-window-control'));
    expect(actions).toEqual(['minimize', 'toggle-maximize', 'close']);

    const user = userEvent.setup();
    for (const control of controls) {
      await user.click(control);
    }
    expect(calls).toEqual([
      ['plugin:window|minimize', { label: 'main' }],
      ['plugin:window|toggle_maximize', { label: 'main' }],
      ['plugin:window|close', { label: 'main' }],
    ]);
  });

  it('窗口控制区独立于聊天主题内容', () => {
    Object.defineProperty(window.navigator, 'userAgent', { value: WIN_UA, configurable: true });
    window.__TAURI_INTERNALS__ = { invoke: async () => undefined };

    render(<AppWorkbar route="transcript" connected={true} threadId="s1" threadTitle="第一问" />);

    const workbar = screen.getByTestId('workbar');
    const content = workbar.querySelector('[data-workbar-content]');
    const controls = workbar.querySelector('[data-window-controls]');
    expect(controls).not.toBeNull();
    expect(content?.contains(controls)).toBe(false);
    expect(controls?.parentElement).toBe(workbar);
  });

  it('窗口控制区左右等宽占位，让聊天主题内容保持居中', () => {
    Object.defineProperty(window.navigator, 'userAgent', { value: WIN_UA, configurable: true });
    window.__TAURI_INTERNALS__ = { invoke: async () => undefined };

    render(<AppWorkbar route="transcript" connected={true} threadId="s1" threadTitle="第一问" />);

    const workbar = screen.getByTestId('workbar');
    const balance = workbar.querySelector('[data-window-controls-balance]');
    const content = workbar.querySelector('[data-workbar-content]');
    const controls = workbar.querySelector('[data-window-controls]');

    expect(balance).not.toBeNull();
    expect(Array.from(workbar.children)).toEqual([balance, content, controls]);
  });
});
