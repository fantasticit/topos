import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { DesktopSurfaceWindow } from '@/app/composition/DesktopSurfaceWindow.js';

const connection = vi.hoisted(() => ({
  bridge: undefined as HostBridge | undefined,
  attempts: 0,
  changed: undefined as ((value: HostBridge | undefined) => void) | undefined,
}));
vi.mock('@/platform/host/host-watch.js', () => ({
  watchHostBridge: async (options: { onBridge(value: HostBridge | undefined): void }) => {
    connection.attempts += 1;
    connection.changed = options.onBridge;
    options.onBridge(connection.bridge);
  },
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

it('摘要窗握手前不展示任务，恢复后只传原任务归属，断连重新遮挡', async () => {
  window.history.replaceState({}, '', '/?desktopSurface=summary');
  const invoke = vi.fn(async (_command: string, _args?: unknown) => undefined);
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const listeners = new Set<Parameters<HostBridge['subscribe']>[0]>();
  let privacy = { phase: 'covered', generation: 1 };
  let privacyUnavailable = false;
  const call = vi.fn(async (method: string) => {
    if (method === 'desktop.privacy.read' && privacyUnavailable) {
      throw new Error('offline');
    }
    if (method.startsWith('desktop.privacy.')) {
      return privacy;
    }
    if (method === 'desktop.lifecycle.inspect') {
      return { epoch: 'current', barrierId: null };
    }
    if (method === 'desktop.windows.register') {
      return { windowId: 'status-a', recoveryKey: 'secret', hostEpoch: 'current' };
    }
    if (method === 'desktop.summary.read') {
      return {
        covered: false,
        taskCoverage: [],
        tasks: [{ workspaceId: 'scope-a', sessionId: 'task-a', state: 'running' }],
        usage: { state: 'complete', tokens: null },
      };
    }
    return method === 'appearance.theme-packs' ? [] : {};
  });
  connection.bridge = {
    call,
    attach: vi.fn(),
    close: vi.fn(),
    closed: new Promise(() => undefined),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as HostBridge;
  const view = render(<DesktopSurfaceWindow summary />);
  const surface = () => view.container.querySelector('section');
  await waitFor(() => expect(call).toHaveBeenCalledWith('desktop.summary.read', expect.anything()));
  // 隐私遮挡期间内容区隐藏，不可能触发返回任务。
  expect(surface()?.closest('[hidden]')).not.toBeNull();
  expect(invoke.mock.calls.some(([command]) => command === 'open_task_window')).toBe(false);
  await act(async () => {
    privacy = { phase: 'visible', generation: 2 };
    for (const listener of [...listeners]) {
      listener({ type: 'desktop', change: 'appearance' });
    }
  });
  await waitFor(() => expect(surface()?.closest('[hidden]')).toBeNull());
  const task = await waitFor(() => {
    const found = [...surface()!.querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === null,
    );
    expect(found).toBeDefined();
    return found!;
  });
  fireEvent.click(task);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('open_task_window', {
      workspaceId: 'scope-a',
      sessionId: 'task-a',
    }),
  );
  await act(async () => {
    privacyUnavailable = true;
    for (const listener of [...listeners]) {
      listener({ type: 'desktop', change: 'appearance' });
    }
  });
  await waitFor(() => expect(surface()?.closest('[hidden]')).not.toBeNull());
  await act(async () => {
    connection.changed?.(undefined);
  });
  expect(surface()?.closest('[hidden]')).not.toBeNull();
  // 独立窗口不再读取或配置已删除的任务浮窗。
  const commands = invoke.mock.calls.map(([command]) => command);
  expect(commands.filter((command) => command.includes('status_window'))).toEqual([]);
  const methods = call.mock.calls.map(([method]) => method);
  expect(
    methods.filter(
      (method) => method.startsWith('task-island.') || method.startsWith('task-status.'),
    ),
  ).toEqual([]);
});

it('断连隐私遮挡内的恢复动作重新进入连接管理器', async () => {
  connection.bridge = undefined;
  const before = connection.attempts;
  const view = render(<DesktopSurfaceWindow summary />);
  await waitFor(() => expect(connection.attempts).toBe(before + 1));
  fireEvent.click(view.container.querySelector('[data-privacy-retry]')!);
  await waitFor(() => expect(connection.attempts).toBe(before + 2));
});
