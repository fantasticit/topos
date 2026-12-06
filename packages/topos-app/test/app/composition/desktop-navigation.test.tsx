import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@/app/App.js';
import { createFakeHost } from '@/../test/fake-host.js';

/**
 * 原生壳转来的导航（系统通知、深链接）：冷启动时请求先于页面到达，由原生壳记下，
 * 页面连上后台服务后取走执行；运行中直接派发的「打开设置」打开对应那一页。
 *
 * 判据看结构：转录区挂的是哪条任务、设置导航里哪一格是当前页，不看文案。
 */
type Globals = { __TAURI_INTERNALS__?: { invoke: (command: string) => Promise<unknown> } };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as Globals).__TAURI_INTERNALS__;
});

function hostWithSessions() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: '工作区' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return [
        { sessionId: 's1', workspaceId: 'main', phase: 'idle', preview: 's1' },
        { sessionId: 's2', workspaceId: 'main', phase: 'idle', preview: 's2' },
      ];
    }
    return original(method, params);
  };
  return host;
}

it('冷启动前记下的打开任务请求，在页面连上后台服务后执行', async () => {
  const commands: string[] = [];
  (window as Globals).__TAURI_INTERNALS__ = {
    invoke: async (command) => {
      commands.push(command);
      if (command !== 'desktop_navigation_ready') {
        throw new Error('本用例只提供导航这一条原生命令');
      }
      return { kind: 'task', workspaceId: 'main', sessionId: 's2' };
    },
  };
  const host = hostWithSessions();
  const view = render(<App bridge={host} />);
  await waitFor(() => expect(host.attached).toContain('s2'));
  act(() => host.emit({ type: 'status', sessionId: 's2', phase: 'idle', pending: [] }));
  await waitFor(() =>
    expect(
      view.container.querySelector('[data-main="transcript"]')?.getAttribute('data-session-id'),
    ).toBe('s2'),
  );
  expect(commands.filter((one) => one === 'desktop_navigation_ready')).toHaveLength(1);
});

it('运行中派发的打开设置请求打开对应那一页；不认识的页面回落到现有导航', async () => {
  const host = hostWithSessions();
  const view = render(<App bridge={host} />);
  fireEvent.click(await view.findByRole('button', { name: '退出引导' }));
  const current = () =>
    view.baseElement
      .querySelector('[data-settings-pane][aria-current="page"]')
      ?.getAttribute('data-settings-pane');
  act(() => {
    window.dispatchEvent(new CustomEvent('desktop-open-settings', { detail: { pane: 'model' } }));
  });
  await waitFor(() => expect(current()).toBe('model'));
  act(() => {
    window.dispatchEvent(
      new CustomEvent('desktop-open-settings', { detail: { pane: 'no-such-pane' } }),
    );
  });
  await waitFor(() => expect(current()).toBeTruthy());
  expect(current()).not.toBe('no-such-pane');
});
