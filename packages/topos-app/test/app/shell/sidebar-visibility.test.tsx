import { render, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SidebarWorkspaceGroups } from '@/app/shell/SidebarWorkspaceGroups.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
afterEach(cleanup);
it('实时会话仍保留可打开状态，但隐藏归属不进入工作区任务行', () => {
  const sessions: UiSession[] = [
    { sessionId: 'visible', workspaceId: 'w', phase: 'idle', pendingRequests: [] },
    {
      sessionId: 'private',
      workspaceId: 'w',
      phase: 'idle',
      pendingRequests: [],
      presentation: { hidden: true },
    },
  ];
  const view = render(
    <SidebarWorkspaceGroups
      sessions={sessions}
      workspaces={[{ id: 'w', name: '本机项目' }]}
      currentWorkspaceId="w"
      currentSessionId="private"
      onSelectSession={vi.fn()}
    />,
  );
  expect(view.container.querySelectorAll('[data-session]')).toHaveLength(1);
  expect(view.container.querySelector('[data-session="visible"]')).not.toBeNull();
  expect(view.container.querySelector('[data-session="private"]')).toBeNull();
});

it('导航选中任务或隐藏会话时保留目录树节点、行内操作与滚动位置', () => {
  const state = {
    ...initialState(),
    workspaceId: 'w',
    sessions: [
      { sessionId: 'visible', workspaceId: 'w', phase: 'idle' as const, pendingRequests: [] },
    ],
  };
  const props = {
    workspaces: [{ id: 'w', name: '本机项目' }],
    dispatch: vi.fn(),
    onArchiveSession: vi.fn(),
  };
  const view = render(<AppSidebar {...props} state={state} />);
  const scroll = view.container.querySelector('[data-sidebar-scroll]')!;
  const row = view.container.querySelector('[data-session="visible"]')!;
  const action = row.parentElement!.querySelectorAll('button');
  const originalClass = row.className;
  scroll.scrollTop = 96;
  for (const currentSessionId of ['visible', 'private']) {
    view.rerender(
      <AppSidebar {...props} state={{ ...state, currentSessionId, route: 'transcript' }} />,
    );
    expect(view.container.querySelector('[data-sidebar-scroll]')).toBe(scroll);
    expect(scroll.scrollTop).toBe(96);
    expect(view.container.querySelector('[data-session="visible"]')).toBe(row);
    expect(row.className).toBe(originalClass);
    expect([...row.parentElement!.querySelectorAll('button')]).toEqual([...action]);
  }
});
