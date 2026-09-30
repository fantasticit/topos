import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { ShellTitlebarTools } from '@/app/shell/ShellTitlebarTools.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';

afterEach(cleanup);

describe('桌面标题栏承载窗口级入口', () => {
  it('展开态常驻折栏、搜索与更多，新建任务仍由侧栏承载', () => {
    render(<App initial={{ ...initialState(), workspaceId: 'w1' }} />);

    const titlebar = document.querySelector('[data-shell-titlebar]');
    const sidebar = document.querySelector('[data-sidebar]');
    const toggle = document.querySelector('[data-collapse-sidebar]');
    const search = document.querySelector('[data-session-search-toggle]');
    const more = document.querySelector('[data-shell-more-toggle]');

    expect(titlebar).not.toBeNull();
    expect(titlebar?.contains(toggle)).toBe(true);
    expect(titlebar?.contains(search)).toBe(true);
    expect(titlebar?.contains(more)).toBe(true);
    expect(titlebar?.querySelector('[data-titlebar-new-task]')).toBeNull();
    expect(sidebar?.contains(toggle)).toBe(false);
    expect(sidebar?.contains(search)).toBe(false);
  });

  it('侧栏关闭后在搜索与更多之间补出新建任务，且不把任务标题塞进第一层', () => {
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', sidebarCollapsed: true }}
      />,
    );

    const titlebar = document.querySelector('[data-shell-titlebar]');
    const tools = Array.from(titlebar?.querySelectorAll('button') ?? []);
    const newTask = titlebar?.querySelector('[data-titlebar-new-task]');
    const search = titlebar?.querySelector('[data-session-search-toggle]');
    const more = titlebar?.querySelector('[data-shell-more-toggle]');
    const threadTitle = document.querySelector('[data-workbar-thread]');

    expect(newTask).not.toBeNull();
    expect(tools.indexOf(search as HTMLButtonElement)).toBeLessThan(
      tools.indexOf(newTask as HTMLButtonElement),
    );
    expect(tools.indexOf(newTask as HTMLButtonElement)).toBeLessThan(
      tools.indexOf(more as HTMLButtonElement),
    );
    expect(titlebar?.contains(threadTitle)).toBe(false);
  });

  it('顶部入口继续驱动原来的折栏与命令面板行为', () => {
    render(<App initial={{ ...initialState(), workspaceId: 'w1' }} />);

    fireEvent.click(document.querySelector('[data-collapse-sidebar]') as Element);
    expect(document.querySelector('[data-sidebar]')).toBeNull();
    expect(document.querySelector('[data-titlebar-new-task]')).not.toBeNull();

    fireEvent.click(document.querySelector('[data-session-search-toggle]') as Element);
    expect(document.querySelector('[data-palette]')).not.toBeNull();
  });

  it('关闭态新建与更多菜单把动作交回应用组合', async () => {
    const onNew = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <ShellTitlebarTools
        collapsed
        shortcuts={DEFAULT_APP_SHORTCUTS}
        onSearch={() => undefined}
        actions={{ toggleSidebar: () => undefined, onNew, onOpenSettings }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
    expect(onNew).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: '更多操作' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '设置' }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });
});
