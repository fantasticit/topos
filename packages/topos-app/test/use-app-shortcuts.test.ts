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

function shortcutProps(overrides: Partial<Parameters<typeof useAppShortcuts>[0]> = {}) {
  return {
    state: initialState(),
    dispatch: vi.fn(),
    toggleSidebar: vi.fn(),
    onNew: vi.fn(),
    onFind: vi.fn(),
    onArtifacts: vi.fn(),
    onStop: vi.fn(),
    busy: false,
    ...overrides,
  };
}

/**
 * antd 的对话框关掉之后节点仍留在文档里（`removeOnLeave` 缺省为假、Portal 不自毁），
 * 因此「文档里有没有 `role=dialog`」问不出「此刻有没有浮层」。判据只能是焦点归属。
 */
it('关闭后仍留在文档里的对话框节点不会封死快捷键', () => {
  const stale = document.createElement('div');
  stale.setAttribute('role', 'dialog');
  document.body.append(stale);
  const toggleSidebar = vi.fn();
  renderHook(() => useAppShortcuts(shortcutProps({ toggleSidebar })));
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
  stale.remove();
  expect(toggleSidebar).toHaveBeenCalledOnce();
});

it('焦点落在对话框内时应用快捷键让位给对话框', () => {
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  const inner = document.createElement('button');
  dialog.append(inner);
  document.body.append(dialog);
  const toggleSidebar = vi.fn();
  renderHook(() => useAppShortcuts(shortcutProps({ toggleSidebar })));
  fireEvent.keyDown(inner, { code: 'KeyB', ctrlKey: true });
  dialog.remove();
  expect(toggleSidebar).not.toHaveBeenCalled();
});

it('文本输入框里的 Escape 归输入框，不顺手中断运行', () => {
  const input = document.createElement('input');
  document.body.append(input);
  const onStop = vi.fn();
  renderHook(() => useAppShortcuts(shortcutProps({ onStop, busy: true })));
  fireEvent.keyDown(input, { code: 'Escape' });
  expect(onStop).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { code: 'Escape' });
  input.remove();
  expect(onStop).toHaveBeenCalledOnce();
});

it('字号快捷键沿外观面板的档位走，不落到档位之间', () => {
  const dispatch = vi.fn();
  const state = { ...initialState(), typeSize: 14 };
  renderHook(() => useAppShortcuts(shortcutProps({ state, dispatch })));
  fireEvent.keyDown(window, { code: 'Minus', ctrlKey: true });
  expect(dispatch).toHaveBeenCalledWith({ type: 'appearance', appearance: { typeSize: 12 } });
  fireEvent.keyDown(window, { code: 'Equal', ctrlKey: true });
  expect(dispatch).toHaveBeenCalledWith({ type: 'appearance', appearance: { typeSize: 15 } });
});

it('字号到达档位两端后不再移动', () => {
  const dispatch = vi.fn();
  renderHook(() =>
    useAppShortcuts(shortcutProps({ state: { ...initialState(), typeSize: 22 }, dispatch })),
  );
  fireEvent.keyDown(window, { code: 'Equal', ctrlKey: true });
  expect(dispatch).toHaveBeenCalledWith({ type: 'appearance', appearance: { typeSize: 22 } });
});
