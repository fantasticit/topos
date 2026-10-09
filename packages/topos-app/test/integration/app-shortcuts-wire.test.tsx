import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { asFileEntries } from '@/../test/fixtures/file-entries';

afterEach(cleanup);
it('设置快捷键连接到真实设置窗口', async () => {
  render(<App initial={initialState()} />);
  fireEvent.keyDown(window, { key: ',', code: 'Comma', ctrlKey: true });
  // 设置页按需加载（`lazy-overlays.tsx`），打开之后要等它加载完。
  await waitFor(() => expect(document.querySelector('[data-overlay="settings"]')).not.toBeNull());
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
    if (['expert.list', 'library.search', 'library.search-all'].includes(method)) {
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

/**
 * **判的是屏幕上真出现了一条提示，不是某个模块的方法被调过。**
 *
 * 这里原先 `vi.spyOn(message, 'info')` 盯着 antd 的静态 `message`。提示条改走
 * `ConfigProvider` 之内那一份实例之后（`app-statics.tsx`），静态那个对象再也不会被碰，
 * 而"用户到底看没看见反馈"这件事本来就不该由"哪个对象被调用"来代表——换一条出声的
 * 路它就该照样绿。
 */
it('当前对话没有产物时，产物快捷键给出反馈而不是静默吃掉按键', async () => {
  render(<App initial={initialState()} />);
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true, shiftKey: true });
  await waitFor(() => {
    expect(document.querySelector('.ant-message-notice')).not.toBeNull();
  });
});

/**
 * 接线本身要守住「取最近那件」——只测 `latestArtifactOf` 的话，调用点改回 `find` 也不会红。
 */
it('产物快捷键打开的是当前对话最近的一件产物', async () => {
  const onRetrieve = vi.fn(async () => ({ mediaType: 'text/plain', bytes: 'AA==' }));
  const row = (id: string, createdAt: number) => ({
    id,
    name: id,
    kind: 'file',
    status: 'ready',
    bytes: 1,
    mediaType: 'text/plain',
    sessionId: 's1',
    createdAt,
  });
  render(
    <App
      files={asFileEntries([row('older', 1), row('newest', 9)])}
      onRetrieve={onRetrieve}
      initial={{
        ...initialState(),
        workspaceId: 'w',
        currentSessionId: 's1',
        route: 'transcript',
        sessions: [{ sessionId: 's1', workspaceId: 'w', phase: 'idle', pendingRequests: [] }],
      }}
    />,
  );
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true, shiftKey: true });
  await waitFor(() => expect(onRetrieve).toHaveBeenCalledWith('newest'));
});
