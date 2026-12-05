import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@/app/App.js';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { DesktopBehaviorSettings } from '@/features/preferences/index.js';
import { createFakeHost } from '@/../test/fake-host.js';

/**
 * R39：独立任务浮窗整体删除。主窗口侧栏与对话中的任务展示不受影响，
 * 独立窗口经原生壳转来的「打开任务」仍由主窗口接收。
 */
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const REMOVED_PANE = 'task-island';

function removedCalls(calls: readonly { method: string }[]) {
  return calls
    .map((call) => call.method)
    .filter((method) => method.startsWith('task-island.') || method === 'task-status.snapshot');
}

it('主窗口侧栏照常显示任务状态，对话照常打开，且不再读写浮窗偏好', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const host = createFakeHost();
  const original = host.call.bind(host);
  const sessions = [
    { sessionId: 's1', workspaceId: 'main', phase: 'running', preview: 's1' },
    { sessionId: 's2', workspaceId: 'main', phase: 'needs-input', preview: 's2' },
  ];
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: '工作区' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return sessions;
    }
    return original(method, params);
  };
  const view = render(<App bridge={host} />);
  fireEvent.click(await view.findByRole('button', { name: '退出引导' }));
  const row = (sessionId: string) => view.container.querySelector(`[data-session="${sessionId}"]`);
  await waitFor(() => {
    expect(row('s1')?.getAttribute('data-phase')).toBe('running');
    expect(row('s2')?.getAttribute('data-phase')).toBe('needs-input');
  });
  fireEvent.click(row('s1')!);
  await waitFor(() => expect(host.attached).toContain('s1'));
  act(() => host.emit({ type: 'status', sessionId: 's1', phase: 'running', pending: [] }));
  await waitFor(() =>
    expect(
      view.container.querySelector('[data-main="transcript"]')?.getAttribute('data-session-id'),
    ).toBe('s1'),
  );
  // 菜单栏摘要等独立窗口经原生壳派发的事件，仍由主窗口打开对应任务。
  act(() => {
    window.dispatchEvent(
      new CustomEvent('desktop-open-task', { detail: { workspaceId: 'main', sessionId: 's2' } }),
    );
  });
  await waitFor(() => expect(host.attached).toContain('s2'));
  act(() => host.emit({ type: 'status', sessionId: 's2', phase: 'idle', pending: [] }));
  await waitFor(() =>
    expect(
      view.container.querySelector('[data-main="transcript"]')?.getAttribute('data-session-id'),
    ).toBe('s2'),
  );
  expect(removedCalls(host.calls)).toEqual([]);
});

it('设置导航与任务管理目录不再出现浮窗页面', () => {
  const dispatch = vi.fn();
  for (const pane of ['user', 'task-management']) {
    const view = render(<AppSettings initialPane={pane} dispatch={dispatch} />);
    const panes = [...view.container.querySelectorAll('[data-settings-pane]')].map((node) =>
      node.getAttribute('data-settings-pane'),
    );
    expect(panes.length).toBeGreaterThan(0);
    expect(panes).not.toContain(REMOVED_PANE);
    for (const button of view.container.querySelectorAll('button')) {
      fireEvent.click(button);
    }
    expect(dispatch.mock.calls.map(([action]) => action?.pane)).not.toContain(REMOVED_PANE);
    view.unmount();
  }
});

it('应用行为设置不再提供前往浮窗配置的入口', async () => {
  const navigate = vi.fn();
  const call = vi.fn(async () => ({}));
  const view = render(<DesktopBehaviorSettings call={call} visible navigate={navigate} />);
  await waitFor(() => expect(view.container.querySelectorAll('button').length).toBeGreaterThan(0));
  for (const button of view.container.querySelectorAll('button')) {
    fireEvent.click(button);
  }
  expect(navigate.mock.calls.map(([tab]) => tab)).not.toContain(REMOVED_PANE);
});
