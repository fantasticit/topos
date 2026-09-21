import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);
it('侧栏新建入口使用后台空会话，重复点击不创建', async () => {
  const call = vi.fn(async (method: string) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return [{ sessionId: 'unused', workspaceId: 'main', phase: 'idle', createdAt: 1 }];
    }
    if (method === 'model.list') {
      return { currentId: null, profiles: [] };
    }
    if (method === 'session.create') {
      return { sessionId: 'wrong-new', workspaceId: 'main' };
    }
    if (method === 'session.is-empty') {
      return { empty: true };
    }
    return [];
  });
  const attach = vi.fn();
  const bridge: HostBridge = {
    call,
    attach,
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: new Promise(() => undefined),
  };
  render(<App bridge={bridge} initial={{ ...initialState(), workspaceId: 'main' }} />);
  await waitFor(() => expect(document.querySelector('[data-session="unused"]')).not.toBeNull());
  const user = userEvent.setup();
  await user.click(document.querySelector('[data-nav="new"]')!);
  await waitFor(() => expect(attach).toHaveBeenCalledWith('unused'));
  await user.click(document.querySelector('[data-nav="new"]')!);
  expect(call.mock.calls.filter(([method]) => method === 'session.create')).toHaveLength(0);
  expect(document.querySelectorAll('[data-session]')).toHaveLength(1);
});

it('外部预填入口创建独立任务，不复用普通空会话', async () => {
  const { renderHook, act } = await import('@testing-library/react');
  const { useExternalWorkflow } = await import('@/app/composition/use-external-workflow.js');
  const call = vi.fn(async (method: string) =>
    method === 'session.create' ? { sessionId: 'fresh', workspaceId: 'main' } : [],
  );
  const onNativeNew = vi.fn(async () => 'existing-draft');
  const dispatch = vi.fn();
  const bridge: HostBridge = {
    call,
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: new Promise(() => undefined),
  };
  const { result } = renderHook(() =>
    useExternalWorkflow({
      bridge,
      capabilities: [{ id: 'external-agent', enabled: true }],
      current: undefined,
      sessions: [],
      onNativeNew,
      lastInput: { text: '' },
      state: { ...initialState(), workspaceId: 'main' },
      workspaces: [{ id: 'main', name: 'main' }],
      dispatch,
      dispatchLive: vi.fn(),
    }),
  );
  await act(async () => {
    await result.current.chooseExternal?.();
  });
  expect(call).toHaveBeenCalledWith('session.create', { workspaceId: 'main' });
  expect(onNativeNew).not.toHaveBeenCalled();
  expect(dispatch).toHaveBeenCalledWith({ type: 'begin', sessionId: 'fresh', workspaceId: 'main' });
});
