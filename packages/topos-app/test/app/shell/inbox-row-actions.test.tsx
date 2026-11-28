import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskSidebar } from '@/features/conversation/ui/tasks/TaskSidebar';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime';
import {
  TaskManagementContext,
  type Management,
} from '@/features/conversation/ui/tasks/task-management-context';
import type { HostBridge } from '@/platform/host/host-bridge';

afterEach(cleanup);
it('已处理行仍打开原任务，完成和唤回只更改收件箱状态', async () => {
  const open = vi.fn(),
    configureArchive = vi.fn();
  const items = [
    {
      ref: { workspaceId: 'w', sessionId: 'a' },
      title: '任务甲',
      section: 'snoozed',
      tagIds: [],
      activityRevision: 1,
      running: false,
      error: false,
      needsResponse: true,
      snooze: null,
    },
    {
      ref: { workspaceId: 'w', sessionId: 'b' },
      title: '任务乙',
      section: 'archived',
      tagIds: [],
      activityRevision: 1,
      running: false,
      error: false,
      needsResponse: false,
      snooze: null,
    },
  ];
  const call = vi.fn(async (method: string) => {
    if (method === 'task.inbox.wake') {
      items[0]!.section = 'attention';
    }
    if (method === 'task.inbox.complete') {
      items[0]!.section = 'archived';
    }
    return { items: items.map((item) => ({ ...item })), incompleteWorkspaceIds: [] };
  });
  const bridge = { call, subscribe: () => () => undefined } as unknown as HostBridge;
  const management = {
    mode: 'inbox',
    setMode: vi.fn(),
    setFacts: vi.fn(),
    view: {},
    facts: [],
  } as unknown as Management;
  const view = render(
    <TaskRuntimeProvider
      bridge={bridge}
      workspaceId="w"
      workspaces={[{ id: 'w', name: '工作区' }]}
      refresh={async () => undefined}
      open={open}
      create={async () => undefined}
      select={async () => undefined}
      prefill={vi.fn()}
      configureModel={vi.fn()}
      configureArchive={configureArchive}
      modelReady
    >
      <TaskManagementContext.Provider value={management}>
        <TaskSidebar />
      </TaskManagementContext.Provider>
    </TaskRuntimeProvider>,
  );
  await waitFor(() => expect(view.container.querySelector('[data-session="b"]')).not.toBeNull());
  fireEvent.click(view.container.querySelector('[data-session="b"]')!);
  expect(open).toHaveBeenCalledWith('w', 'b');
  expect(configureArchive).not.toHaveBeenCalled();
  open.mockClear();
  const row = () => view.container.querySelector('[data-session="a"]')!.parentElement!;
  fireEvent.click(row().querySelector('[aria-label="提前取回"]')!);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('task.inbox.wake', { workspaceId: 'w', sessionId: 'a' }),
  );
  await waitFor(() => expect(row().querySelector('[aria-label="完成"]')).not.toBeNull());
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(row().querySelector('[aria-label="完成"]')!);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('task.inbox.complete', { workspaceId: 'w', sessionId: 'a' }),
  );
  await waitFor(() => expect(items[0]!.section).toBe('archived'));
  expect(open).not.toHaveBeenCalled();
  expect(configureArchive).not.toHaveBeenCalled();
});
