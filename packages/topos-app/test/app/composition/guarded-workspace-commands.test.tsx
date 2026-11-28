import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { NavigationGuardProvider, NavigationGuardDialog } from '@/shared/ui/NavigationGuard.js';
import { useWindowDraft } from '@/shared/ui/use-window-draft.js';
import { useGuardedWorkspaceCommands } from '@/app/composition/use-guarded-navigation.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);
it('真实新建命令在确认前不调用宿主，确认后才创建并选择会话', async () => {
  const call = vi.fn(async () => ({
    sessionId: 'new-session',
    workspaceId: 'workspace',
    phase: 'idle',
  }));
  const dispatch = vi.fn();
  const bridge: HostBridge = {
    call,
    subscribe: () => () => undefined,
    attach: vi.fn(),
    close: vi.fn(),
    closed: new Promise(() => undefined),
  };
  function Controls() {
    const [text, setText] = useState('未发送');
    const input = useRef<HTMLInputElement>(null);
    useWindowDraft(text, 0, { active: () => input.current !== null, discard: () => setText('') });
    const commands = useGuardedWorkspaceCommands({
      bridge,
      state: { ...initialState(), workspaceId: 'workspace' },
      current: undefined,
      workspaces: [{ id: 'workspace', name: '当前工作区' }],
      dispatch,
      dispatchLive: vi.fn(),
      onSend: undefined,
    });
    return (
      <>
        <input ref={input} value={text} onChange={(event) => setText(event.target.value)} />
        <button onClick={() => void commands.handleNew()}>新建任务</button>
      </>
    );
  }
  render(
    <NavigationGuardProvider>
      <Controls />
      <NavigationGuardDialog />
    </NavigationGuardProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
  expect(call).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '仍要离开' }),
  );
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('session.create', { workspaceId: 'workspace' }),
  );
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith({
      type: 'begin',
      sessionId: 'new-session',
      workspaceId: 'workspace',
    }),
  );
});

it('跨工作区历史恢复只确认一次，确认前不改变位置', async () => {
  const dispatch = vi.fn();
  const call = vi.fn(async (method: string) =>
    method === 'session.resolve'
      ? { workspaceId: 'previous', sessionId: 'previous-session', phase: 'idle' }
      : [],
  );
  function Controls() {
    const [text, setText] = useState('未发送');
    const input = useRef<HTMLInputElement>(null);
    useWindowDraft(text, 0, { active: () => input.current !== null, discard: () => setText('') });
    const commands = useGuardedWorkspaceCommands({
      bridge: { call } as unknown as HostBridge,
      state: { ...initialState(), workspaceId: 'current' },
      current: undefined,
      workspaces: [
        { id: 'current', name: '当前工作区' },
        { id: 'previous', name: '上一工作区' },
      ],
      dispatch,
      dispatchLive: vi.fn(),
      onSend: undefined,
    });
    return (
      <>
        <input ref={input} value={text} onChange={(event) => setText(event.target.value)} />
        <button
          data-browse-history
          onClick={() =>
            commands.handleBrowseHistory({
              workspaceId: 'previous',
              route: 'transcript',
              sessionId: 'previous-session',
            })
          }
        >
          返回历史位置
        </button>
      </>
    );
  }
  const view = render(
    <NavigationGuardProvider>
      <Controls />
      <NavigationGuardDialog />
    </NavigationGuardProvider>,
  );
  fireEvent.click(view.container.querySelector('[data-browse-history]')!);
  expect(dispatch).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '仍要离开' }),
  );
  await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2));
  expect(call).toHaveBeenCalledWith('session.resolve', {
    workspaceId: 'previous',
    sessionId: 'previous-session',
  });
  expect(dispatch).toHaveBeenNthCalledWith(1, { type: 'workspace', workspaceId: 'previous' });
  expect(dispatch).toHaveBeenNthCalledWith(2, {
    type: 'restore-location',
    location: { workspaceId: 'previous', route: 'transcript', sessionId: 'previous-session' },
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
