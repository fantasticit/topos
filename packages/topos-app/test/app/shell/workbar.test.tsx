/**
 * 沉浸式工作栏承载当前位置、连接异常与当前会话，不复制输入卡中的模型信息。
 * 工作栏同时提供无边框窗口所需的顶部拖拽入口。
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AppWorkbar } from '@/app/shell/AppWorkbar.js';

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
  it('工作栏与内容都能拖动无边框窗口', () => {
    render(<AppWorkbar route="transcript" connected={true} />);
    const workbar = screen.getByTestId('workbar');
    const content = workbar.querySelector('[data-workbar-content]');

    expect(workbar.getAttribute('data-workbar')).toBe('immersive');
    expect(workbar.hasAttribute('data-tauri-drag-region')).toBe(true);
    expect(content?.hasAttribute('data-tauri-drag-region')).toBe(true);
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

  it('对话与新建任务页不重复路由标题，管理页才标当前所在位置', () => {
    render(<AppWorkbar route="transcript" connected={true} />);
    expect(document.querySelector('[data-testid="workbar-title"]')).toBeNull();

    cleanup();
    render(<AppWorkbar route="launchpad" connected={true} />);
    expect(document.querySelector('[data-testid="workbar-title"]')).toBeNull();

    for (const route of ['library', 'connectors'] as const) {
      cleanup();
      render(<AppWorkbar route={route} connected={true} />);
      expect(screen.getByTestId('workbar-title').getAttribute('data-workbar-route')).toBe(route);
    }
  });

  it('自带工作台导航的插件不重复呈现普通页面工作栏', () => {
    render(<AppWorkbar route="agent-collaboration" connected={true} />);

    expect(screen.queryByTestId('workbar')).toBeNull();
  });
});

describe('只呈现有真实能力的信息', () => {
  it('工作栏里没有占位按钮', () => {
    render(<AppWorkbar route="transcript" connected={true} />);

    expect(screen.getByTestId('workbar').querySelectorAll('button')).toHaveLength(0);
  });

  it('窗口控制区不进入聊天主题所在的工作栏', () => {
    Object.defineProperty(window.navigator, 'userAgent', { value: WIN_UA, configurable: true });
    window.__TAURI_INTERNALS__ = { invoke: async () => undefined };

    render(<AppWorkbar route="transcript" connected={true} threadId="s1" threadTitle="第一问" />);

    const workbar = screen.getByTestId('workbar');
    expect(workbar.querySelector('[data-window-controls]')).toBeNull();
    expect(workbar.querySelectorAll('button')).toHaveLength(0);
    expect(workbar.getAttribute('data-window-controls-layout')).toBe('balanced');
    expect(workbar.querySelectorAll('[data-window-controls-balance]')).toHaveLength(2);
  });

  it('Windows 的普通页面只在右侧给窗口按钮留位，标题从内容起点开始', () => {
    Object.defineProperty(window.navigator, 'userAgent', { value: WIN_UA, configurable: true });
    window.__TAURI_INTERNALS__ = { invoke: async () => undefined };

    render(<AppWorkbar route="launchpad" connected={true} />);
    expect(screen.getByTestId('workbar').getAttribute('data-window-controls-layout')).toBe(
      'balanced',
    );
    expect(
      screen.getByTestId('workbar').querySelectorAll('[data-window-controls-balance]'),
    ).toHaveLength(2);

    for (const route of ['library', 'connectors', 'workflows', 'automation'] as const) {
      cleanup();
      render(<AppWorkbar route={route} connected={true} />);

      const workbar = screen.getByTestId('workbar');
      expect(workbar.getAttribute('data-window-controls-layout')).toBe('end-safe');
      expect(workbar.querySelectorAll('[data-window-controls-balance]')).toHaveLength(1);
    }
  });
});
