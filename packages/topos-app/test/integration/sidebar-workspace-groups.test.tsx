import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import type { UiSession } from '@/features/conversation/model/index.js';

afterEach(cleanup);

function task(sessionId: string, workspaceId: string): UiSession {
  return {
    sessionId,
    workspaceId,
    phase: 'idle',
    preview: sessionId,
    pendingRequests: [],
  } as UiSession;
}

describe('侧栏工作区层级', () => {
  it('先按工作区分组，再把任务放进所属工作区', () => {
    const view = render(
      <AppSidebar
        state={{
          ...initialState(),
          workspaceId: 'w-a',
          sessions: [task('s-a', 'w-a'), task('s-b', 'w-b')],
        }}
        dispatch={() => undefined}
        workspaces={[
          { id: 'w-a', name: 'A' },
          { id: 'w-b', name: 'B' },
        ]}
      />,
    );

    const groupA = view.container.querySelector('[data-workspace-group="w-a"]');
    const groupB = view.container.querySelector('[data-workspace-group="w-b"]');
    expect(groupA?.querySelector('[data-session="s-a"]')).not.toBeNull();
    expect(groupA?.querySelector('[data-session="s-b"]')).toBeNull();
    expect(groupB?.querySelector('[data-session="s-b"]')).not.toBeNull();
  });

  it('点击其他工作区的任务时先切换工作区，再选中任务', () => {
    const dispatch = vi.fn();
    const onSelectWorkspace = vi.fn();
    const view = render(
      <AppSidebar
        state={{ ...initialState(), workspaceId: 'w-a', sessions: [task('s-b', 'w-b')] }}
        dispatch={dispatch}
        workspaces={[
          { id: 'w-a', name: 'A' },
          { id: 'w-b', name: 'B' },
        ]}
        onSelectWorkspace={onSelectWorkspace}
      />,
    );

    fireEvent.click(view.container.querySelector('[data-session="s-b"]') as HTMLElement);

    expect(onSelectWorkspace).toHaveBeenCalledWith('w-b');
    expect(dispatch).toHaveBeenCalledWith({ type: 'select-session', sessionId: 's-b' });
  });

  /*
   * **筛选入口从搜索框换成了状态筛选**：命令面板那个 change 把侧栏的搜索框删掉、
   * 搜索并进 `⌘K`，于是侧栏只剩状态这一档筛选。这条用例守的行为没变——**在筛，
   * 就不留没有匹配任务的空工作区**。
   */
  it('筛选结果不保留没有匹配任务的空工作区', () => {
    const view = render(
      <AppSidebar
        state={{
          ...initialState(),
          sessions: [task('s-a', 'w-a'), { ...task('s-b', 'w-b'), phase: 'running' }],
        }}
        dispatch={() => undefined}
        workspaces={[
          { id: 'w-a', name: 'A' },
          { id: 'w-b', name: 'B' },
        ]}
      />,
    );

    fireEvent.click(view.container.querySelector('[data-session-filter-toggle]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-task-filter="idle"]') as HTMLElement);

    expect(view.container.querySelector('[data-workspace-group="w-a"]')).not.toBeNull();
    expect(view.container.querySelector('[data-workspace-group="w-b"]')).toBeNull();
  });

  it('工作区标题旁的新增入口在当前侧栏打开创建对话框', () => {
    const view = render(
      <AppSidebar
        state={initialState()}
        dispatch={() => undefined}
        workspaces={[]}
        onCreateWorkspace={() => undefined}
      />,
    );

    fireEvent.click(view.container.querySelector('[data-create-workspace]') as HTMLElement);

    expect(document.querySelector('[data-workspace-create-modal]')).not.toBeNull();
  });

  it('从工作区行新建任务时明确带上该工作区', () => {
    const onNewInWorkspace = vi.fn();
    const view = render(
      <AppSidebar
        state={initialState()}
        dispatch={() => undefined}
        workspaces={[{ id: 'w-a', name: 'A' }]}
        onNewInWorkspace={onNewInWorkspace}
      />,
    );

    fireEvent.click(view.container.querySelector('[data-new-task-workspace="w-a"]') as Element);

    expect(onNewInWorkspace).toHaveBeenCalledWith('w-a');
  });

  it('更多菜单把重命名与移除意图交给上层，移除前需要确认', async () => {
    const user = userEvent.setup();
    const onRenameWorkspace = vi.fn();
    const onRemoveWorkspace = vi.fn();
    const view = render(
      <AppSidebar
        state={initialState()}
        dispatch={() => undefined}
        workspaces={[{ id: 'w-a', name: 'A' }]}
        onRenameWorkspace={onRenameWorkspace}
        onRemoveWorkspace={onRemoveWorkspace}
      />,
    );

    await user.click(
      view.container.querySelector('[data-sidebar-workspace-menu="w-a"]') as Element,
    );
    await user.click(document.querySelector('[data-workspace-action="rename"]') as Element);
    fireEvent.change(document.querySelector('[data-workspace-rename-input]') as Element, {
      target: { value: '新名称' },
    });
    await user.click(document.querySelector('[data-workspace-rename-confirm]') as Element);
    expect(onRenameWorkspace).toHaveBeenCalledWith('w-a', '新名称');

    await user.click(
      view.container.querySelector('[data-sidebar-workspace-menu="w-a"]') as Element,
    );
    await user.click(document.querySelector('[data-workspace-action="remove"]') as Element);
    expect(onRemoveWorkspace).not.toHaveBeenCalled();
    await user.click(document.querySelector('[data-workspace-remove-confirm]') as Element);
    expect(onRemoveWorkspace).toHaveBeenCalledWith('w-a');
  });

  it('重命名或移除失败时保留确认界面并允许重试', async () => {
    const user = userEvent.setup();
    const onRenameWorkspace = vi
      .fn()
      .mockRejectedValueOnce(new Error('名称已被占用'))
      .mockResolvedValue(undefined);
    const onRemoveWorkspace = vi
      .fn()
      .mockRejectedValueOnce(new Error('登记暂时无法写入'))
      .mockResolvedValue(undefined);
    const view = render(
      <AppSidebar
        state={initialState()}
        dispatch={() => undefined}
        workspaces={[{ id: 'w-a', name: 'A' }]}
        onRenameWorkspace={onRenameWorkspace}
        onRemoveWorkspace={onRemoveWorkspace}
      />,
    );

    await user.click(
      view.container.querySelector('[data-sidebar-workspace-menu="w-a"]') as Element,
    );
    await user.click(document.querySelector('[data-workspace-action="rename"]') as Element);
    const input = document.querySelector('[data-workspace-rename-input]') as Element;
    await user.clear(input);
    await user.type(input, '新名称');
    await user.click(document.querySelector('[data-workspace-rename-confirm]') as Element);
    expect((await view.findByRole('alert')).textContent).toContain('名称已被占用');
    expect((input as HTMLInputElement).value).toBe('新名称');
    await user.click(document.querySelector('[data-workspace-rename-confirm]') as Element);
    await waitFor(() => expect(document.querySelector('[data-workspace-rename-modal]')).toBeNull());

    await user.click(
      view.container.querySelector('[data-sidebar-workspace-menu="w-a"]') as Element,
    );
    await user.click(document.querySelector('[data-workspace-action="remove"]') as Element);
    await user.click(document.querySelector('[data-workspace-remove-confirm]') as Element);
    expect((await view.findByRole('alert')).textContent).toContain('登记暂时无法写入');
    await user.click(document.querySelector('[data-workspace-remove-confirm]') as Element);
    await waitFor(() => expect(document.querySelector('[data-workspace-remove-modal]')).toBeNull());
  });
});
