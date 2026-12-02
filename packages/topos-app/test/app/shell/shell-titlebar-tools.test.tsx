import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ShellTitlebarTools } from '@/app/shell/ShellTitlebarTools.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';
import {
  TaskManagementContext,
  type Management,
} from '@/features/conversation/ui/tasks/task-management-context.js';

afterEach(cleanup);
it('展开态操作可执行，收起后仅保留可聚焦的侧栏开关', () => {
  const toggleSidebar = vi.fn();
  const goBack = vi.fn();
  const goForward = vi.fn();
  const setMode = vi.fn();
  const management = { mode: 'list', facts: [], setMode } as unknown as Management;
  const viewOf = (collapsed: boolean) => (
    <TaskManagementContext.Provider value={management}>
      <ShellTitlebarTools
        collapsed={collapsed}
        shortcuts={DEFAULT_APP_SHORTCUTS}
        history={{ canBack: true, canForward: true, goBack, goForward }}
        actions={{ toggleSidebar, onNew: vi.fn(), onOpenSettings: vi.fn() }}
      />
    </TaskManagementContext.Provider>
  );
  const view = render(viewOf(false));
  expect(screen.getAllByRole('button')).toHaveLength(4);
  expect(screen.queryByRole('button', { name: '设置' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '后退' }));
  fireEvent.click(screen.getByRole('button', { name: '前进' }));
  fireEvent.click(view.container.querySelector('[data-task-list-mode-toggle]')!);
  expect(goBack).toHaveBeenCalledOnce();
  expect(goForward).toHaveBeenCalledOnce();
  expect(setMode).toHaveBeenCalledWith('inbox');
  view.rerender(viewOf(true));
  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0]).toBe(view.container.querySelector('[data-collapse-sidebar]'));
  expect(view.container.querySelector('[data-shell-more-toggle]')).toBeNull();
  expect(view.container.querySelector('[data-task-list-mode-toggle]')).toBeNull();
  expect(screen.queryByRole('button', { name: '后退' })).toBeNull();
  expect(screen.queryByRole('button', { name: '前进' })).toBeNull();
  buttons[0]!.focus();
  expect(document.activeElement).toBe(buttons[0]);
  fireEvent.click(buttons[0]!);
  expect(toggleSidebar).toHaveBeenCalledOnce();
});
