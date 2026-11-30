import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { TaskStatusWindow } from '@/app/composition/TaskStatusWindow.js';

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

it('独立窗握手前不展示任务，跨窗口恢复后只传原任务归属，断连重新遮挡', async () => {
  window.history.replaceState({}, '', '/?desktopSurface=task-status');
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
    if (method === 'task-island.preferences.get') {
      return { enabled: true, position: 'top', display: 'main' };
    }
    if (method === 'task-status.snapshot') {
      return {
        epoch: 'current',
        revision: 1,
        connected: true,
        incompleteWorkspaceIds: [],
        items: [
          {
            workspaceId: 'scope-a',
            sessionId: 'task-a',
            state: 'running',
            phase: 'running',
            statusRevision: 1,
          },
        ],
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
  const view = render(<TaskStatusWindow />);
  await waitFor(() => expect(call).toHaveBeenCalledWith('task-status.snapshot'));
  expect(view.queryByRole('list')).toBeNull();
  expect(invoke.mock.calls.some(([command]) => command === 'open_task_window')).toBe(false);
  await act(async () => {
    privacy = { phase: 'visible', generation: 2 };
    for (const listener of [...listeners]) {
      listener({ type: 'desktop', change: 'appearance' });
    }
  });
  const list = await view.findByRole('list');
  const button = list.querySelector('button');
  expect(button).not.toBeNull();
  fireEvent.click(button!);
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
  expect(view.queryByRole('list')).toBeNull();
  await act(async () => {
    connection.changed?.(undefined);
  });
  expect(view.queryByRole('list')).toBeNull();
});

it('断连隐私遮挡内的恢复动作重新进入连接管理器', async () => {
  connection.bridge = undefined;
  const before = connection.attempts;
  const view = render(<TaskStatusWindow />);
  await waitFor(() => expect(connection.attempts).toBe(before + 1));
  fireEvent.click(view.container.querySelector('[data-privacy-retry]')!);
  await waitFor(() => expect(connection.attempts).toBe(before + 2));
});
