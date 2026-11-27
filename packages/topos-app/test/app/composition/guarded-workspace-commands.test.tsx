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
