import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';

import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import type { TaskRowControls } from '@/features/conversation/ui/task-row-controls.js';
import {
  TaskManagementContext,
  type Management,
} from '@/features/conversation/ui/tasks/task-management-context.js';
import type { TaskViewFact } from '@/features/conversation/model/task-view.js';

afterEach(cleanup);

const workspaces = [{ id: 'w', name: '工作区' }];

function session(sessionId: string, preview: string): UiSession {
  return { sessionId, workspaceId: 'w', phase: 'idle', pendingRequests: [], preview };
}

function renderSidebar(controls: TaskRowControls, facts: readonly TaskViewFact[] = []) {
  const management = {
    setEntries: vi.fn(),
    facts,
    setFacts: vi.fn(),
    navigation: {},
    view: {},
  } as unknown as Management;
  const state = { ...initialState(), sessions: [session('a', '整理文档'), session('b', '周报')] };
  return render(
    <TaskManagementContext.Provider value={management}>
      <AppSidebar
        state={state}
        dispatch={vi.fn()}
        workspaces={workspaces}
        taskRowControls={controls}
        onArchiveSession={vi.fn()}
      />
    </TaskManagementContext.Provider>,
  );
}

function row(container: HTMLElement, id: string): HTMLElement {
  return container.querySelector<HTMLElement>(`[data-session="${id}"]`)!;
}

async function openMenu(container: HTMLElement, id: string) {
  fireEvent.contextMenu(row(container, id));
  await waitFor(() => expect(document.querySelector('[data-task-row-action]')).not.toBeNull());
}

// 关掉的菜单节点会留在文档里，取最后打开的那一份。
function action(key: string): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>(`[data-task-row-action="${key}"]`)].at(-1) ?? null
  );
}

it('U18 未查看的任务行尾有圆点（读屏有名字），菜单里「标为已读」清掉它', async () => {
  const markRead = vi.fn();
  const view = renderSidebar({ isUnviewed: (id) => id === 'a', markRead });
  expect(
    row(view.container, 'a').querySelector('[data-unviewed-dot]')?.getAttribute('aria-label'),
  ).toBeTruthy();
  expect(row(view.container, 'b').querySelector('[data-unviewed-dot]')).toBeNull();
  await openMenu(view.container, 'a');
  fireEvent.click(action('mark-read')!);
  expect(markRead).toHaveBeenCalledWith('a');
  cleanup();
  const other = renderSidebar({ isUnviewed: () => false, markRead });
  await openMenu(other.container, 'a');
  // 没有未查看标记时不摆「标为已读」。
  expect(action('mark-read')).toBeNull();
});

it('U19 右键菜单列出整理动作；⇧F10 用键盘打开同一份菜单；删除与归档交给对应动作', async () => {
  const remove = vi.fn();
  const setPinned = vi.fn(async () => undefined);
  const view = renderSidebar({ rename: vi.fn(), setPinned, remove });
  fireEvent.keyDown(row(view.container, 'b'), { key: 'F10', shiftKey: true });
  await waitFor(() => expect(action('rename')).not.toBeNull());
  expect(action('pin')).not.toBeNull();
  expect(action('archive')).not.toBeNull();
  fireEvent.click(action('delete')!);
  expect(remove).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'b' }));
  await openMenu(view.container, 'a');
  fireEvent.click(action('pin')!);
  expect(setPinned).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'a' }), true);
});

it('U19 用户置顶的任务进「已置顶」组（组空不出），菜单项变为取消置顶', async () => {
  const setPinned = vi.fn(async () => undefined);
  const facts = [{ ref: { workspaceId: 'w', sessionId: 'b' }, tagIds: [], pinned: true }];
  const view = renderSidebar({ setPinned }, facts);
  const group = view.container.querySelector('[data-pinned-group]')!;
  expect(group.querySelector('[data-session="b"]')).not.toBeNull();
  expect(group.querySelector('[data-session="a"]')).toBeNull();
  expect(view.container.querySelector('[data-workspace-groups] [data-session="b"]')).toBeNull();
  await openMenu(view.container, 'b');
  fireEvent.click(action('pin')!);
  expect(setPinned).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'b' }), false);
  cleanup();
  const none = renderSidebar({ setPinned });
  expect(none.container.querySelector('[data-pinned-group]')).toBeNull();
});

it('U22 「重命名当前任务」快捷键点名的那一行进入改名，并交回请求', async () => {
  const consumeRenameRequest = vi.fn();
  const view = renderSidebar({
    rename: vi.fn(async () => undefined),
    renameRequest: { sessionId: 'b', nonce: 1 },
    consumeRenameRequest,
  });
  const input = await waitFor(() => {
    const found = view.container.querySelector<HTMLInputElement>('[data-session-rename] input');
    expect(found).not.toBeNull();
    return found!;
  });
  expect(input.value).toBe('周报');
  expect(view.container.querySelectorAll('[data-session-rename]')).toHaveLength(1);
  expect(consumeRenameRequest).toHaveBeenCalled();
});

it('U19 双击就地改名：Enter 保存去空白；空名与 Esc 不保存；失败留在编辑态并报错', async () => {
  const rename = vi.fn(async () => undefined);
  const view = renderSidebar({ rename });
  fireEvent.doubleClick(row(view.container, 'a'));
  const input = () =>
    view.container.querySelector<HTMLInputElement>('[data-session-rename] input')!;
  fireEvent.change(input(), { target: { value: '  新名字  ' } });
  fireEvent.keyDown(input(), { key: 'Enter' });
  await waitFor(() => expect(rename).toHaveBeenCalledWith(expect.anything(), '新名字'));
  await waitFor(() => expect(view.container.querySelector('[data-session-rename]')).toBeNull());
  fireEvent.doubleClick(row(view.container, 'a'));
  fireEvent.change(input(), { target: { value: '   ' } });
  fireEvent.keyDown(input(), { key: 'Enter' });
  fireEvent.doubleClick(row(view.container, 'b'));
  fireEvent.change(input(), { target: { value: '另一个' } });
  fireEvent.keyDown(input(), { key: 'Escape' });
  expect(rename).toHaveBeenCalledTimes(1);
  // 放弃改名后焦点在下一帧还给那一行；等它落定再开始下一次改名。
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  rename.mockRejectedValueOnce(new Error('冲突'));
  fireEvent.doubleClick(row(view.container, 'a'));
  fireEvent.change(input(), { target: { value: '会失败' } });
  await act(async () => {
    fireEvent.keyDown(input(), { key: 'Enter' });
  });
  await waitFor(() =>
    expect(view.container.querySelector('[data-session-rename] [role="alert"]')).not.toBeNull(),
  );
  expect(input().getAttribute('aria-invalid')).toBe('true');
});
