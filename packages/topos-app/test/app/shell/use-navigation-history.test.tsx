import { act, renderHook } from '@testing-library/react';
import { useReducer } from 'react';
import { expect, it, vi } from 'vitest';
import { initialState, reduceApp } from '@/app/composition/app-state';
import { useNavigationHistory } from '@/app/shell/use-navigation-history';

it('后退、前进恢复工作区，分叉导航丢弃旧前进记录', () => {
  const { result } = renderHook(() => {
    const [state, dispatch] = useReducer(reduceApp, { ...initialState(), workspaceId: 'a' });
    const history = useNavigationHistory(
      state,
      (target) => {
        dispatch({ type: 'workspace', workspaceId: target.workspaceId });
        dispatch({ type: 'route', route: target.route });
      },
      ['a', 'b'],
    );
    return { state, dispatch, history };
  });
  act(() => result.current.dispatch({ type: 'route', route: 'plugins' }));
  act(() => result.current.dispatch({ type: 'workspace', workspaceId: 'b' }));
  act(() => result.current.history.goBack());
  expect(result.current.state.workspaceId).toBe('a');
  expect(result.current.state.route).toBe('plugins');
  act(() => result.current.history.goForward());
  expect(result.current.state.workspaceId).toBe('b');
  act(() => result.current.history.goBack());
  act(() => result.current.dispatch({ type: 'route', route: 'workspaces' }));
  expect(result.current.history.canForward).toBe(false);
  act(() => result.current.history.goBack());
  expect(result.current.state.route).toBe('plugins');
});

it('后台状态不入栈；已删除会话不再成为返回目标', () => {
  const { result } = renderHook(() => {
    const [state, dispatch] = useReducer(reduceApp, { ...initialState(), workspaceId: 'a' });
    const history = useNavigationHistory(
      state,
      (target) => dispatch({ type: 'route', route: target.route }),
      ['a'],
    );
    return { state, dispatch, history };
  });
  act(() => result.current.dispatch({ type: 'sidebar', collapsed: true }));
  expect(result.current.history.canBack).toBe(false);
  act(() => result.current.dispatch({ type: 'select-session', sessionId: 'removed' }));
  act(() => result.current.dispatch({ type: 'route', route: 'plugins' }));
  act(() => result.current.history.goBack());
  expect(result.current.state.route).toBe('launchpad');
});

it('恢复会话时同时恢复它所属的工作区', () => {
  const { result } = renderHook(() => {
    const [state, dispatch] = useReducer(reduceApp, {
      ...initialState(),
      workspaceId: 'a',
      sessions: [
        { sessionId: 'session-a', workspaceId: 'a', phase: 'idle' as const, pendingRequests: [] },
      ],
    });
    const history = useNavigationHistory(
      state,
      (target) => {
        dispatch({ type: 'workspace', workspaceId: target.workspaceId });
        if (target.sessionId !== null) {
          dispatch({ type: 'select-session', sessionId: target.sessionId });
        } else {
          dispatch({ type: 'route', route: target.route });
        }
      },
      ['a', 'b'],
    );
    return { state, dispatch, history };
  });
  act(() => result.current.dispatch({ type: 'select-session', sessionId: 'session-a' }));
  act(() => result.current.dispatch({ type: 'workspace', workspaceId: 'b' }));
  act(() => result.current.history.goBack());
  expect(result.current.state.workspaceId).toBe('a');
  expect(result.current.state.currentSessionId).toBe('session-a');
  expect(result.current.state.route).toBe('transcript');
});

it('设置分页与配置详情属于位置，返回不创建任务并保留前进路径', () => {
  const { result } = renderHook(() => {
    const [state, dispatch] = useReducer(reduceApp, { ...initialState(), workspaceId: 'a' });
    const history = useNavigationHistory(
      state,
      (target) => dispatch({ type: 'restore-location', location: target }),
      ['a'],
    );
    return { state, dispatch, history };
  });
  act(() => result.current.dispatch({ type: 'open-settings', pane: 'user' }));
  act(() => result.current.dispatch({ type: 'open-settings', pane: 'about' }));
  act(() => result.current.history.goBack());
  expect(result.current.state.overlay).toBe('settings');
  expect(result.current.state.settingsPane).toBe('user');
  act(() => result.current.history.goBack());
  expect(result.current.state.overlay).toBe('none');
  act(() => result.current.history.goForward());
  expect(result.current.state.settingsPane).toBe('user');
  act(() => result.current.dispatch({ type: 'open-settings', pane: 'storage' }));
  expect(result.current.history.canForward).toBe(false);
});

it('跳过已删除目标并提示；重复位置不增加历史，拒绝恢复不移动游标', async () => {
  const notice = vi.fn();
  let accept = false;
  const { result } = renderHook(() => {
    const [state, dispatch] = useReducer(reduceApp, {
      ...initialState(),
      workspaceId: 'a',
      sessions: [
        { sessionId: 'one', workspaceId: 'a', phase: 'idle' as const, pendingRequests: [] },
      ],
    });
    const history = useNavigationHistory(
      state,
      async (target) => {
        if (accept) {
          dispatch({ type: 'restore-location', location: target });
        }
        return accept;
      },
      ['a'],
      { notice },
    );
    return { state, dispatch, history };
  });
  expect(result.current.history.canBack).toBe(false);
  act(() => result.current.dispatch({ type: 'select-session', sessionId: 'one' }));
  act(() => result.current.dispatch({ type: 'route', route: 'plugins' }));
  act(() => result.current.dispatch({ type: 'route', route: 'plugins' }));
  act(() => result.current.dispatch({ type: 'sessions', sessions: [] }));
  await act(async () => result.current.history.goBack());
  expect(result.current.state.route).toBe('plugins');
  expect(notice).toHaveBeenCalled();
  accept = true;
  await act(async () => result.current.history.goBack());
  expect(result.current.state.route).toBe('launchpad');
  expect(result.current.history.canBack).toBe(false);
});
