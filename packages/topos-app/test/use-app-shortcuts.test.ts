import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import { adjacentSessionId, useAppShortcuts } from '@/use-app-shortcuts.js';
import { initialState } from '@/app-state.js';

it('任务切换沿侧栏的创建时间顺序，到达边界不跳转', () => {
  const state = {
    ...initialState(),
    currentSessionId: 'middle',
    sessions: [
      {
        sessionId: 'old',
        workspaceId: 'ws',
        phase: 'idle' as const,
        pendingRequests: [],
        createdAt: 1,
      },
      {
        sessionId: 'new',
        workspaceId: 'ws',
        phase: 'idle' as const,
        pendingRequests: [],
        createdAt: 3,
      },
      {
        sessionId: 'middle',
        workspaceId: 'ws',
        phase: 'idle' as const,
        pendingRequests: [],
        createdAt: 2,
      },
    ],
  };
  expect(adjacentSessionId(state, -1)).toBe('new');
  expect(adjacentSessionId(state, 1)).toBe('old');
  expect(adjacentSessionId({ ...state, currentSessionId: 'old' }, 1)).toBeUndefined();
});

afterEach(cleanup);

it('重绑定后的运行停止快捷键生效，原组合与清除后的组合不停止运行', () => {
  const onStop = vi.fn();
  const state = initialState();
  const props = {
    state: { ...state, appShortcuts: { ...state.appShortcuts, stopGeneration: 'modifier|KeyJ' } },
    dispatch: vi.fn(),
    toggleSidebar: vi.fn(),
    onNew: vi.fn(),
    onFind: vi.fn(),
    onArtifacts: vi.fn(),
    onStop,
    busy: true,
  };
  const hook = renderHook((input) => useAppShortcuts(input), { initialProps: props });
  fireEvent.keyDown(window, { code: 'Escape' });
  expect(onStop).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { code: 'KeyJ', ctrlKey: true });
  expect(onStop).toHaveBeenCalledTimes(1);
  hook.rerender({
    ...props,
    state: {
      ...props.state,
      appShortcuts: { ...props.state.appShortcuts, stopGeneration: 'none' },
    },
  });
  fireEvent.keyDown(window, { code: 'KeyJ', ctrlKey: true });
  expect(onStop).toHaveBeenCalledTimes(1);
});

it.each(['Minus', 'Digit0'])('带 Shift 的 %s 自定义组合不会被字号命令抢走', (code) => {
  const state = initialState();
  const onNew = vi.fn();
  const dispatch = vi.fn();
  renderHook(() =>
    useAppShortcuts({
      state: {
        ...state,
        appShortcuts: { ...state.appShortcuts, newTask: `modifier|shift|${code}` },
      },
      dispatch,
      toggleSidebar: vi.fn(),
      onNew,
      onFind: vi.fn(),
      onArtifacts: vi.fn(),
      onStop: vi.fn(),
      busy: false,
    }),
  );
  fireEvent.keyDown(window, { code, ctrlKey: true, shiftKey: true });
  expect(onNew).toHaveBeenCalledOnce();
  expect(dispatch).toHaveBeenCalledWith({ type: 'route', route: 'launchpad' });
});
