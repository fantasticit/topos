import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render as render2,
  renderHook,
  waitFor,
} from '@testing-library/react';

import { App } from '@/app/App.js';
import { useSidebarTasks } from '@/app/composition/use-sidebar-tasks.js';
import { createFakeHost } from '@/../test/fake-host.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/app-shortcuts.js';
import type { UiSession } from '@/features/conversation/model/index.js';

afterEach(cleanup);

/**
 * U22「跳到下一个需要处理的任务」按**更新时间**从近到远排，不按创建时间。
 *
 * 夹具里两者方向相反：先建的那条最近才有动静。按创建时间排会先跳到后建的那条。
 */
const asking = (sessionId: string, createdAt: number): UiSession => ({
  sessionId,
  workspaceId: 'w',
  phase: 'needs-input',
  pendingRequests: [],
  createdAt,
});

const sessions = [asking('older-but-active', 1), asking('newer-but-quiet', 2)];

function render(dispatch = vi.fn()) {
  const hook = renderHook(() =>
    useSidebarTasks({
      bridge: undefined,
      state: {
        workspaceId: 'w',
        currentSessionId: null,
        route: 'launchpad',
        appShortcuts: DEFAULT_APP_SHORTCUTS,
      },
      sessions,
      dispatchLive: vi.fn(),
      actions: undefined,
      dispatch,
    }),
  );
  return { hook, dispatch };
}

it('U22 ⌘J 先去最近有动静的那条，而不是最近创建的那条', () => {
  const { hook, dispatch } = render();
  act(() =>
    hook.result.current.sidebarProps.onTaskFacts([
      { ref: { workspaceId: 'w', sessionId: 'older-but-active' }, tagIds: [], activityAt: 300 },
      { ref: { workspaceId: 'w', sessionId: 'newer-but-quiet' }, tagIds: [], activityAt: 100 },
    ]),
  );
  hook.result.current.taskCommands.nextAttention?.();
  expect(dispatch).toHaveBeenLastCalledWith({
    type: 'select-session',
    sessionId: 'older-but-active',
  });
});

it('U22 主窗口里按 ⌘J：侧栏读到的任务事实一路送到排序', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const host = createFakeHost();
  const original = host.call.bind(host);
  let factsRead = false;
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'w', name: '工作区' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return sessions.map((one) => ({ ...one, preview: one.sessionId }));
    }
    if (method === 'task.attention.snapshot') {
      factsRead = true;
      return {
        items: [
          { ref: { workspaceId: 'w', sessionId: 'older-but-active' }, tagIds: [], activityAt: 300 },
          { ref: { workspaceId: 'w', sessionId: 'newer-but-quiet' }, tagIds: [], activityAt: 100 },
        ],
        incompleteWorkspaceIds: [],
      };
    }
    return original(method, params);
  };
  const view = render2(<App bridge={host} />);
  fireEvent.click(await view.findByRole('button', { name: '退出引导' }));
  await waitFor(() =>
    expect(view.container.querySelector('[data-session="older-but-active"]')).not.toBeNull(),
  );
  await waitFor(() => expect(factsRead).toBe(true));
  // 快照回来之后再按：读到的事实要先经侧栏报上去。
  await act(async () => Promise.resolve());
  fireEvent.keyDown(window, { code: 'KeyJ', ctrlKey: true, metaKey: true });
  await waitFor(() => expect(host.attached[0]).toBe('older-but-active'));
});

it('U22 任务事实还没到时退回创建时间', () => {
  const { hook, dispatch } = render();
  hook.result.current.taskCommands.nextAttention?.();
  expect(dispatch).toHaveBeenLastCalledWith({
    type: 'select-session',
    sessionId: 'newer-but-quiet',
  });
});
