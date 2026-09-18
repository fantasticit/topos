import { initialState } from '@/app/composition/app-state.js';
import { adjacentSessionId, useAppShortcuts } from '@/app/routing/use-app-shortcuts.js';
import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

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

it('字号到达档位两端后不再移动，也不留下一次无谓的重渲染', () => {
  const dispatch = vi.fn();
  renderHook(() =>
    useAppShortcuts(shortcutProps({ state: { ...initialState(), typeSize: 22 }, dispatch })),
  );
  fireEvent.keyDown(window, { code: 'Equal', ctrlKey: true });
  expect(dispatch).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { code: 'Minus', ctrlKey: true });
  expect(dispatch).toHaveBeenCalledWith({ type: 'appearance', appearance: { typeSize: 20 } });
});

it('改成带修饰键的停止绑定后，输入框里也停得下来', () => {
  const input = document.createElement('input');
  document.body.append(input);
  const onStop = vi.fn();
  const state = initialState();
  renderHook(() =>
    useAppShortcuts(
      shortcutProps({
        state: {
          ...state,
          appShortcuts: { ...state.appShortcuts, stopGeneration: 'modifier|shift|KeyX' },
        },
        onStop,
        busy: true,
      }),
    ),
  );
  fireEvent.keyDown(input, { code: 'KeyX', ctrlKey: true, shiftKey: true });
  input.remove();
  expect(onStop).toHaveBeenCalledOnce();
});

it('落在档位之外的旧字号：缩小归位到档位，放大到顶后不再改动', () => {
  const dispatch = vi.fn();
  renderHook(() =>
    useAppShortcuts(shortcutProps({ state: { ...initialState(), typeSize: 23 }, dispatch })),
  );
  fireEvent.keyDown(window, { code: 'Minus', ctrlKey: true });
  expect(dispatch).toHaveBeenCalledWith({ type: 'appearance', appearance: { typeSize: 22 } });
  dispatch.mockClear();
  fireEvent.keyDown(window, { code: 'Equal', ctrlKey: true });
  expect(dispatch).not.toHaveBeenCalled();
});

it('档位之间的旧字号放大时走到下一个更大的档位', () => {
  const dispatch = vi.fn();
  renderHook(() =>
    useAppShortcuts(shortcutProps({ state: { ...initialState(), typeSize: 13 }, dispatch })),
  );
  fireEvent.keyDown(window, { code: 'Equal', ctrlKey: true });
  expect(dispatch).toHaveBeenCalledWith({ type: 'appearance', appearance: { typeSize: 14 } });
});

/*
 * **全局按键监听只装一次。** 它的入参（界面状态、导航那一份）在根组件每一帧都是新对象；
 * 列进依赖的话，流式输出期间每一帧都要拆一次、再装一次。只装一次还得保证按下去用的
 * 是**最新**那一份状态——冻住闭包的后果是快捷键按着挂载那一刻的会话清单走。
 */
it('监听只装一次，按键仍按最新一次渲染的状态处理', () => {
  const add = vi.spyOn(window, 'addEventListener');
  const onNew = vi.fn();
  const base = {
    dispatch: vi.fn(),
    toggleSidebar: vi.fn(),
    onFind: vi.fn(),
    onArtifacts: vi.fn(),
    onStop: vi.fn(),
    busy: false,
  };
  const { rerender } = renderHook(
    (props: Parameters<typeof useAppShortcuts>[0]) => useAppShortcuts(props),
    { initialProps: { ...base, state: { ...initialState() }, onNew: vi.fn() } },
  );
  rerender({ ...base, state: { ...initialState() }, onNew: vi.fn() });
  rerender({ ...base, state: { ...initialState() }, onNew });
  expect(add.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(1);
  // 缺省绑定是 `modifier|KeyN`；jsdom 里的平台不是 macOS，修饰键因此是 Ctrl。
  fireEvent.keyDown(window, { code: 'KeyN', ctrlKey: true });
  expect(onNew).toHaveBeenCalledTimes(1);
  add.mockRestore();
});
