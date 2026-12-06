import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
import type { ArchivedPort, ArchivedTaskPage } from '@/features/archived/index.js';

afterEach(cleanup);

function portWith(pages: ArchivedTaskPage[]): ArchivedPort {
  let index = 0;
  return {
    list: vi.fn(async () => pages[Math.min(index++, pages.length - 1)]!),
    unarchive: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    purge: vi.fn(async () => ({ deleted: 0, failed: 0 })),
  };
}

async function chooseArchived(container: HTMLElement) {
  fireEvent.click(container.querySelector('[data-session-filter-toggle]')!);
  await waitFor(() =>
    expect(document.querySelector('[data-task-filter="archived"]')).not.toBeNull(),
  );
  fireEvent.click(document.querySelector('[data-task-filter="archived"]')!);
}

it('U23 侧栏筛选选「已归档」后列表换成已归档任务，恢复后重取列表、空了给空态', async () => {
  const port = portWith([
    { tasks: [{ sessionId: 's-old', workspaceId: 'w', title: '旧任务' }], unreadable: [] },
    { tasks: [], unreadable: [] },
  ]);
  const view = render(
    <AppSidebar state={initialState()} dispatch={vi.fn()} workspaces={[]} archivedPort={port} />,
  );
  await chooseArchived(view.container);
  await waitFor(() =>
    expect(view.container.querySelector('[data-sidebar-archived]')).not.toBeNull(),
  );
  expect(view.container.querySelector('[data-workspace-groups]')).toBeNull();
  const restore = await waitFor(() => {
    const button = view.container.querySelector('[data-archived-restore="s-old"]');
    expect(button).not.toBeNull();
    return button!;
  });
  // 侧栏那一档不给永久删除。
  expect(view.container.querySelector('[data-testid="archived-row-s-old"] button')).toBe(restore);
  fireEvent.click(restore);
  await waitFor(() =>
    expect(port.unarchive).toHaveBeenCalledWith({ sessionId: 's-old', workspaceId: 'w' }),
  );
  await waitFor(() =>
    expect(view.container.querySelector('[data-sidebar-archived-empty]')).not.toBeNull(),
  );
  expect(port.list).toHaveBeenCalledTimes(2);
});

it('U23 切回其他视图即回到任务列表；没有归档端口时筛选里没有「已归档」', async () => {
  const port = portWith([{ tasks: [], unreadable: [] }]);
  const view = render(
    <AppSidebar state={initialState()} dispatch={vi.fn()} workspaces={[]} archivedPort={port} />,
  );
  await chooseArchived(view.container);
  await waitFor(() =>
    expect(view.container.querySelector('[data-sidebar-archived]')).not.toBeNull(),
  );
  fireEvent.click(view.container.querySelector('[data-session-filter-toggle]')!);
  await waitFor(() => expect(document.querySelector('[data-task-filter="all"]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-task-filter="all"]')!);
  await waitFor(() => expect(view.container.querySelector('[data-sidebar-archived]')).toBeNull());
  expect(view.container.querySelector('[data-workspace-groups]')).not.toBeNull();
  cleanup();
  const bare = render(<AppSidebar state={initialState()} dispatch={vi.fn()} workspaces={[]} />);
  fireEvent.click(bare.container.querySelector('[data-session-filter-toggle]')!);
  await waitFor(() => expect(document.querySelector('[data-task-filter="all"]')).not.toBeNull());
  expect(document.querySelector('[data-task-filter="archived"]')).toBeNull();
});
