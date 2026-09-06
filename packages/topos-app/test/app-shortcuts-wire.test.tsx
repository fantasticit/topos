import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

afterEach(cleanup);
it('设置快捷键连接到真实设置窗口', () => {
  render(<App initial={initialState()} />);
  fireEvent.keyDown(window, { key: ',', code: 'Comma', ctrlKey: true });
  expect(document.querySelector('[data-overlay="settings"]')).not.toBeNull();
});

it.each(['queued', 'needs-input'] as const)('任务处于 %s 时输入框外也可以停止', async (phase) => {
  const sessions = [{ sessionId: 's1', workspaceId: 'w', phase, pendingRequests: [] }];
  const call = vi.fn(async (method: string) => {
    if (method === 'session.list') {
      return sessions;
    }
    if (method === 'workspace.list') {
      return [{ id: 'w', name: '工作区' }];
    }
    if (method === 'model.list') {
      return { currentId: null, profiles: [] };
    }
    if (['skill.list', 'expert.list', 'library.search', 'library.search-all'].includes(method)) {
      return [];
    }
    return { ok: true };
  });
  const bridge = {
    call,
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: new Promise<void>(() => undefined),
  };
  render(
    <App
      bridge={bridge}
      initial={{
        ...initialState(),
        workspaceId: 'w',
        currentSessionId: 's1',
        route: 'transcript',
        sessions: [{ sessionId: 's1', workspaceId: 'w', phase, pendingRequests: [] }],
      }}
    />,
  );
  await waitFor(() => expect(document.querySelector('[data-composer-send="stop"]')).not.toBeNull());
  fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
  expect(call).toHaveBeenCalledWith('session.interrupt', { sessionId: 's1' });
});
