import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { TaskSidebar } from '@/features/conversation/ui/tasks/TaskSidebar.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { ShellTitlebarTools } from '@/app/shell/ShellTitlebarTools.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  TaskManagementContext,
  type Management,
} from '@/features/conversation/ui/tasks/task-management-context.js';

afterEach(cleanup);
function Fixture() {
  const management = {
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
      </TaskManagementContext.Provider>
    </TaskRuntimeProvider>
  );
}
it('任务列表只有一种模式：没有列表模式切换入口，列表始终可见，标题筛选照常生效', async () => {
  const view = render(<Fixture />);
  expect(view.container.querySelector('[data-task-list-mode-toggle]')).toBeNull();
  const scroll = view.container.querySelector('[data-sidebar-scroll]')!;
  expect(scroll.querySelector('[hidden]')).toBeNull();
  const toggle = view.container.querySelector('[data-session-filter-toggle]')!;
  expect(toggle.getAttribute('data-filter-active')).toBe('false');
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(document.querySelector('[data-task-filter="running"]')).not.toBeNull(),
  );
  fireEvent.click(document.querySelector('[data-task-filter="running"]')!);
  await waitFor(() => expect(toggle.getAttribute('data-filter-active')).toBe('true'));
  expect(scroll.querySelector('[hidden]')).toBeNull();
});
