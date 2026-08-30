import { useReducer } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { initialState, reduceApp } from '@/app-state.js';
import { useComposerShortcutHydration } from '@/use-composer-shortcut-hydration.js';
import { createFakeHost } from '@/../test/fake-host.js';

afterEach(cleanup);
it('宿主发送快捷键灌回输入框，不依赖主题插件', async () => {
  const host = createFakeHost();
  host.call = async () => ({ composerSendShortcut: 'enter' });
  const { result } = renderHook(() => {
    const [state, dispatch] = useReducer(reduceApp, initialState());
    useComposerShortcutHydration(host, dispatch);
    return state;
  });
  await waitFor(() => expect(result.current.composerSendShortcut).toBe('enter'));
});
it('主题列表不可用不阻断快捷键，也不需要读取主题列表', async () => {
  const host = createFakeHost();
  const methods: string[] = [];
  host.call = async (method) => {
    methods.push(method);
    if (method === 'desktop.settings') {
      return { composerSendShortcut: 'enter' };
    }
    throw new Error('主题列表不可用');
  };
  const { result } = renderHook(() => {
    const [state, dispatch] = useReducer(reduceApp, initialState());
    useComposerShortcutHydration(host, dispatch);
    return state;
  });
  await waitFor(() => expect(result.current.composerSendShortcut).toBe('enter'));
  expect(methods).toEqual(['desktop.settings']);
});
it('用户先切换后，迟到的启动配置不能覆盖当前选择', async () => {
  let resolve!: (value: unknown) => void;
  const pending = new Promise<unknown>((done) => {
    resolve = done;
  });
  const host = createFakeHost();
  host.call = () => pending;
  const { result } = renderHook(() => {
    const [state, dispatch] = useReducer(reduceApp, initialState());
    useComposerShortcutHydration(host, dispatch);
    return { state, dispatch };
  });
  act(() => result.current.dispatch({ type: 'composer-send-shortcut', shortcut: 'enter' }));
  await act(async () => {
    resolve({ composerSendShortcut: 'modifier-enter' });
    await pending;
  });
  expect(result.current.state.composerSendShortcut).toBe('enter');
});
