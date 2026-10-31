/**
 * 沉浸式工作栏承载当前位置、连接异常与当前会话，不复制输入卡中的模型信息。
 * 工作栏同时提供无边框窗口所需的顶部拖拽入口。
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

  /*
   * UX S3b 裁决 2：非页面型插件界面断连时不各自出说明，靠这枚「未连接」统一表达；它必须是读屏状态
   * 区域，而且区域在断开之前就在——读屏只播报已有区域里的变化，断开那一刻才挂上去的不一定播。
   */
  it('「未连接」标记出现在一个事先就存在的读屏状态区域里', () => {
    const view = render(<AppWorkbar route="transcript" connected={true} />);
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');

    view.rerender(<AppWorkbar route="transcript" connected={false} />);

    expect(screen.getByRole('status')).toBe(region);
    expect(region.contains(screen.getByTestId('workbar-status'))).toBe(true);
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

  it('在对话标题最右侧提供侧栏入口，按钮写出开关状态且不成为窗口拖动区', () => {
    const onToggleInspector = vi.fn();
    render(
      <AppWorkbar
        route="transcript"
        connected
        threadId="s1"
        threadTitle="第一问"
        inspectorOpen={false}
        onToggleInspector={onToggleInspector}
      />,
    );
    const button = screen.getByRole('button', { name: '打开侧边栏' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.parentElement?.lastElementChild).toBe(button);
    expect(button.hasAttribute('data-tauri-drag-region')).toBe(false);
    fireEvent.click(button);
    expect(onToggleInspector).toHaveBeenCalledOnce();
  });

  it('目录贡献的会话观察面与侧栏入口位于同一个操作组，并保持目录顺序与开关状态', () => {
    const onToggleObserver = vi.fn();
    render(
      <AppWorkbar
        route="transcript"
        connected
        threadId="s1"
        threadTitle="第一问"
        inspectorOpen={false}
        onToggleInspector={vi.fn()}
        overlayActions={[
          {
            id: 'fixture-observer',
            title: '运行记录',
            icon: 'pulse',
            open: false,
            onToggle: onToggleObserver,
          },
        ]}
      />,
    );

    const observer = screen.getByRole('button', { name: '打开运行记录' });
    const inspector = screen.getByRole('button', { name: '打开侧边栏' });
    const actions = document.querySelector('[data-workbar-actions]');
    expect(observer.getAttribute('aria-pressed')).toBe('false');
    expect(observer.parentElement).toBe(actions);
    expect(inspector.parentElement).toBe(actions);
    expect(observer.nextElementSibling).toBe(inspector);
    fireEvent.click(observer);
    expect(onToggleObserver).toHaveBeenCalledOnce();
  });

  it('指向工作栏入口时显示动作提示', async () => {
    for (const label of ['打开运行记录', '打开侧边栏']) {
      render(
        <AppWorkbar
          route="transcript"
          connected
          threadId="s1"
          threadTitle="第一问"
          onToggleInspector={vi.fn()}
          overlayActions={[
            {
              id: 'fixture-observer',
              title: '运行记录',
              icon: 'pulse',
              open: false,
              onToggle: vi.fn(),
            },
          ]}
        />,
      );

      fireEvent.mouseEnter(screen.getByRole('button', { name: label }));
      expect(await screen.findByRole('tooltip')).not.toBeNull();
      cleanup();
    }
  });

  it('没有对话时不占一块空标题', () => {
    render(<AppWorkbar route="plugins" connected={true} />);

    expect(document.querySelector('[data-workbar-thread]')).toBeNull();
  });

  it('对话与新建任务页不重复路由标题，管理页才标当前所在位置', () => {
    render(<AppWorkbar route="transcript" connected={true} />);
    expect(document.querySelector('[data-testid="workbar-title"]')).toBeNull();

    cleanup();
    render(<AppWorkbar route="launchpad" connected={true} />);
    expect(document.querySelector('[data-testid="workbar-title"]')).toBeNull();

    for (const route of ['plugins'] as const) {
      cleanup();
      render(<AppWorkbar route={route} connected={true} />);
      expect(screen.getByTestId('workbar-title').getAttribute('data-workbar-route')).toBe(route);
    }
  });

  /**
   * **页标题只有一个主人，连 `layout: 'workbench'` 那一档也不例外。**
   *
   * **这推翻了旧的那一条「自带工作台导航的插件不重复呈现普通页面工作栏」。**
   * 当时插件页确实自带一条面包屑 + 竖排导航的顶栏，两条并排确实是重复；
   * 那条顶栏已经换成了“标题 + 横向页签”（`topos-agent-page-tabs`），于是它只好自己
   * 再画一份页标题——全仓因此有了两种标题元素，而用户看得出来。
   *
   * 判据落在**路由标记**上（`data-workbar-route`），不读标题写的字；
   * 字是文案，改得动，“谁出标题”改不得。
   */
  it('自带工作台导航的插件也走同一条标题带', () => {
    render(<AppWorkbar route="fixture-workbench" routeTitle="插件页" connected={true} />);

    expect(screen.getByTestId('workbar-title').getAttribute('data-workbar-route')).toBe(
      'fixture-workbench',
    );
  });

  it('插件页发布插件工作栏页面语义', () => {
    render(<AppWorkbar route="plugins" connected={true} />);
    expect(screen.getByTestId('workbar').getAttribute('data-workbar-surface')).toBe('plugins');

    cleanup();
    render(<AppWorkbar route="plugin-page" routeTitle="插件页面" connected={true} />);
    expect(screen.getByTestId('workbar').getAttribute('data-workbar-surface')).toBeNull();
    expect(screen.getByTestId('workbar-title').textContent).toBe('插件页面');

    cleanup();
    render(<AppWorkbar route="fixture-files" routeTitle="示例页" connected={true} />);
    expect(screen.getByTestId('workbar').hasAttribute('data-workbar-surface')).toBe(false);
  });
});

describe('只呈现有真实能力的信息', () => {
  it('工作栏里没有占位按钮', () => {
    render(<AppWorkbar route="transcript" connected={true} />);

    expect(screen.getByTestId('workbar').querySelectorAll('button')).toHaveLength(0);
  });

  it('第二层聊天标题行不再为第一层窗口控制保留平衡占位', () => {
    Object.defineProperty(window.navigator, 'userAgent', { value: WIN_UA, configurable: true });
    window.__TAURI_INTERNALS__ = { invoke: async () => undefined };

    render(<AppWorkbar route="transcript" connected={true} threadId="s1" threadTitle="第一问" />);

    const workbar = screen.getByTestId('workbar');
    expect(workbar.querySelector('[data-window-controls]')).toBeNull();
    expect(workbar.querySelectorAll('button')).toHaveLength(0);
    expect(workbar.getAttribute('data-window-controls-layout')).toBe('content');
    expect(workbar.querySelectorAll('[data-window-controls-balance]')).toHaveLength(0);
  });

  it('Windows 的普通页面标题行也从内容起点开始，不重复处理第一层窗控', () => {
    Object.defineProperty(window.navigator, 'userAgent', { value: WIN_UA, configurable: true });
    window.__TAURI_INTERNALS__ = { invoke: async () => undefined };

    render(<AppWorkbar route="launchpad" connected={true} />);
    expect(screen.getByTestId('workbar').getAttribute('data-window-controls-layout')).toBe(
      'content',
    );
    expect(
      screen.getByTestId('workbar').querySelectorAll('[data-window-controls-balance]'),
    ).toHaveLength(0);

    for (const route of ['plugins', 'fixture-planner'] as const) {
      cleanup();
      render(<AppWorkbar route={route} connected={true} />);

      const workbar = screen.getByTestId('workbar');
      expect(workbar.getAttribute('data-window-controls-layout')).toBe('content');
      expect(workbar.querySelectorAll('[data-window-controls-balance]')).toHaveLength(0);
    }
  });
});

describe('插件二级页的工作栏', () => {
  it('返回按钮与面包屑的「插件」都回到列表；当前段是页标题，且只有一个标题元素', () => {
    const onBack = vi.fn();
    render(<AppWorkbar route="plugins" connected={true} subpage={{ title: '插件子页', onBack }} />);

    fireEvent.click(document.querySelector('[data-workbar-back]') as Element);
    fireEvent.click(document.querySelector('[data-workbar-crumb-parent]') as Element);
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(screen.getAllByTestId('workbar-title')).toHaveLength(1);
    expect(
      document.querySelector('[data-workbar-crumb-current]')?.getAttribute('aria-current'),
    ).toBe('page');
    expect(document.querySelector('[data-workbar-crumb-current]')?.textContent).toBe('插件子页');
  });

  it('返回按钮对辅助技术有名字（窄窗口只留图标时仍可读）', () => {
    render(
      <AppWorkbar
        route="plugins"
        connected={true}
        subpage={{ title: '插件子页', onBack: vi.fn() }}
      />,
    );
    expect(screen.getByRole('button', { name: '返回插件列表' })).not.toBeNull();
  });

  it('没有二级页时没有返回按钮与面包屑', () => {
    render(<AppWorkbar route="plugins" connected={true} />);
    expect(document.querySelector('[data-workbar-back]')).toBeNull();
    expect(document.querySelector('[data-workbar-crumb-current]')).toBeNull();
  });
});
