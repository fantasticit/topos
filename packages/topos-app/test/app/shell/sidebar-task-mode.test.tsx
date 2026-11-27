import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { TaskSidebar } from '@/features/conversation/ui/tasks/TaskSidebar.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { ShellTitlebarTools } from '@/app/shell/ShellTitlebarTools.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  TaskManagementContext,
  type Management,
} from '@/features/conversation/ui/tasks/task-management-context.js';

afterEach(cleanup);
function Fixture() {
  const [mode, setMode] = useState<'list' | 'inbox'>('list');
  const management = {
    mode,
    setMode,
    setEntries: vi.fn(),
    facts: [],
    setFacts: vi.fn(),
    navigation: {},
    view: {},
  } as unknown as Management;
  const bridge = {
    call: async () => ({ items: [], incompleteWorkspaceIds: [] }),
    subscribe: () => () => undefined,
  } as unknown as HostBridge;
  return (
    <TaskRuntimeProvider
      bridge={bridge}
      workspaceId="w"
      workspaces={[]}
      refresh={async () => undefined}
      open={vi.fn()}
      create={async () => undefined}
      select={async () => undefined}
      prefill={vi.fn()}
      configureModel={vi.fn()}
      modelReady
    >
      <TaskManagementContext.Provider value={management}>
        <ShellContributionsProvider
          value={{ beforeTasks: <span data-extension />, taskContent: <TaskSidebar /> }}
        >
          <ShellTitlebarTools
            collapsed={false}
            shortcuts={initialState().appShortcuts}
            actions={{ toggleSidebar: vi.fn(), onNew: vi.fn(), onOpenSettings: vi.fn() }}
          />
          <AppSidebar state={initialState()} dispatch={vi.fn()} workspaces={[]} />
        </ShellContributionsProvider>
        <output data-mode>{mode}</output>
      </TaskManagementContext.Provider>
    </TaskRuntimeProvider>
  );
}
it('同一分组菜单切换收件箱与状态筛选，不新增模式分段', async () => {
  const view = render(<Fixture />);
  fireEvent.click(view.container.querySelector('[data-session-filter-toggle]')!);
  await waitFor(() => expect(document.querySelector('[data-task-filter="inbox"]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-task-filter="inbox"]')!);
  expect(view.container.querySelector('[data-mode]')?.textContent).toBe('inbox');
  await waitFor(() =>
    expect(
      view.container.querySelector('[data-sidebar-scroll] section[data-task-view-style]'),
    ).not.toBeNull(),
  );
  expect(view.container.querySelectorAll('[data-session-filter-toggle]')).toHaveLength(1);
  fireEvent.click(document.querySelector('[data-task-filter="running"]')!);
  expect(view.container.querySelector('[data-mode]')?.textContent).toBe('list');
  expect(document.querySelector('[data-task-filter="running"]')?.getAttribute('aria-pressed')).toBe(
    'true',
  );
  fireEvent.click(document.querySelector('[data-task-filter="inbox"]')!);
  fireEvent.click(await view.findByRole('button', { name: '查看全部任务' }));
  expect(view.container.querySelector('[data-mode]')?.textContent).toBe('list');
  expect(document.querySelector('[data-task-filter="all"]')?.getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(view.container.querySelector('[role="radiogroup"]')).toBeNull();
  expect(view.container.querySelectorAll('[data-global-search]')).toHaveLength(1);
  expect(view.container.querySelector('[data-session-search-toggle]')).toBeNull();
});
