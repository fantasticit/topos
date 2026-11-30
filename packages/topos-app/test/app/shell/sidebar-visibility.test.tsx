import { SidebarPluginNavigation } from '@/app/shell/SidebarPluginNavigation.js';
import { render, cleanup, fireEvent } from '@testing-library/react';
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

it('更多菜单平铺扩展入口，选择后仍导航到真实路由', async () => {
  const onSelect = vi.fn();
  const view = render(
    <SidebarPluginNavigation
      items={[
        { id: 'ordinary', title: '示例页面', icon: null },
        { id: 'connected', title: '示例扩展', icon: null, extension: true },
      ]}
      activeRoute="ordinary"
      collapsed={false}
      onSelect={onSelect}
    />,
  );
  fireEvent.click(view.getByRole('button', { name: '更多' }));
  const destination = await view.findByRole('menuitem', { name: '示例扩展' });
  fireEvent.click(destination);
  expect(onSelect).toHaveBeenCalledOnce();
  expect(onSelect).toHaveBeenCalledWith('connected');
});

it('展开更多时清除新建的选中，连接贡献由集合页管理', async () => {
  const view = render(
    <AppSidebar
      state={initialState()}
      dispatch={vi.fn()}
      workspaces={[]}
      additionalNav={[
        { id: 'ordinary', title: '示例页面', icon: null },
        { id: 'connected', title: '示例连接', icon: null, extension: true },
      ]}
    />,
  );
  const create = view.getByRole('button', { name: '新建任务' });
  fireEvent.click(view.getByRole('button', { name: '更多' }));
  await view.findByRole('menuitem', { name: '示例页面' });
  expect(create.getAttribute('data-active')).toBe('false');
  expect(view.queryByRole('menuitem', { name: '示例连接' })).toBeNull();
});

it('底部设置入口打开真实设置页', () => {
  const dispatch = vi.fn();
  const view = render(<AppSidebar state={initialState()} dispatch={dispatch} workspaces={[]} />);
  fireEvent.click(view.getByRole('button', { name: '设置' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'open-settings' });
});
