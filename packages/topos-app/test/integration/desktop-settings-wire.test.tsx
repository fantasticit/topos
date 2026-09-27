import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
  delete window.__TAURI_INTERNALS__;
});

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown> | undefined;
}

const READY = {
  'workspace.list': [{ id: 'ws1', name: 'ws1' }],
  'model.list': {
    profiles: [{ id: 'm1', displayName: 'm1', baseUrl: 'x', model: 'y' }],
    currentId: 'm1',
  },
  'desktop.settings': {
    displayName: '老赵',
    workspaceId: 'ws1',
    keepAwake: false,
    petIndependent: false,
    clientNotifications: true,
  },
};

function renderApp(calls: Call[], desktopSettings = READY['desktop.settings']) {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  const bridge = {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      calls.push({ method, params });
      if (method === 'desktop.settings') {
        return desktopSettings;
      }
      if (method === 'capability.list') {
        return [
          {
            id: 'desktop-pet',
            packageName: '@topos/plugin-desktop-pet',
            enabled: true,
            selfEnabled: true,
          },
        ];
      }
      return method in READY ? READY[method as keyof typeof READY] : inner(method, params);
    },
  } as unknown as HostBridge;
  render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
}

describe('桌面偏好接线', () => {
  it('从宿主灌回偏好，并用各自的 RPC 保存修改', async () => {
    const calls: Call[] = [];
    renderApp(calls);

    await userEvent.click(await waitFor(() => present('[data-settings-pane="user"]')));
    const keepAwake = await waitFor(() => present('[data-keep-awake]'));
    const clientNotifications = document.querySelector(
      '[data-client-notifications]',
    ) as HTMLElement;

    expect(keepAwake.getAttribute('aria-checked')).toBe('false');
    expect(clientNotifications.getAttribute('aria-checked')).toBe('true');
    await userEvent.click(keepAwake);
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: 'desktop.remember-background',
        params: { enabled: true },
      });
    });
    await userEvent.click(clientNotifications);
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: 'desktop.remember-client-notifications',
        params: { enabled: false },
      });
    });
  });

  it('从设置页启用桌宠独立运行，并同时提交壳层与持久化偏好', async () => {
    const calls: Call[] = [];
    const invoke = vi.fn(async () => undefined);
    window.__TAURI_INTERNALS__ = { invoke };
    renderApp(calls);

    await userEvent.click(await waitFor(() => present('[data-settings-pane="pet"]')));
    const independent = await waitFor(() => present('[data-pet-independent]'));
    expect(independent.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(independent);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('set_desktop_pet_independent', { enabled: true });
      expect(calls).toContainEqual({
        method: 'desktop.remember-pet-independent',
        params: { enabled: true },
      });
    });
  });

  it('启动时把已保存的桌宠独立运行策略恢复到壳层', async () => {
    const calls: Call[] = [];
    const invoke = vi.fn(async () => undefined);
    window.__TAURI_INTERNALS__ = { invoke };
    renderApp(calls, { ...READY['desktop.settings'], petIndependent: true });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('set_desktop_pet_independent', { enabled: true });
    });
  });

  it('系统无法启用后台运行时不写入偏好', async () => {
    const calls: Call[] = [];
    const invoke = vi.fn(async (command: string, args?: unknown) => {
      if (command === 'desktop_system_state') {
        return { autostart: false, notificationPermission: 'unavailable' };
      }
      if (
        command === 'set_keep_awake' &&
        (args as { enabled?: boolean } | undefined)?.enabled === true
      ) {
        throw new Error('KEEP_AWAKE_FAILED');
      }
      return undefined;
    });
    window.__TAURI_INTERNALS__ = { invoke };
    renderApp(calls);

    await userEvent.click(await waitFor(() => present('[data-settings-pane="user"]')));
    await userEvent.click(await waitFor(() => present('[data-keep-awake]')));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('set_keep_awake', { enabled: true }));
    expect(calls).not.toContainEqual({
      method: 'desktop.remember-background',
      params: { enabled: true },
    });
  });

  it('关窗策略无法提交时回滚已经写入的偏好', async () => {
    const calls: Call[] = [];
    const invoke = vi.fn(async (command: string, args?: unknown) => {
      if (command === 'desktop_system_state') {
        return { autostart: false, notificationPermission: 'unavailable' };
      }
      if (
        command === 'set_background_enabled' &&
        (args as { enabled?: boolean } | undefined)?.enabled === true
      ) {
        throw new Error('BACKGROUND_COMMIT_FAILED');
      }
      return undefined;
    });
    window.__TAURI_INTERNALS__ = { invoke };
    renderApp(calls);

    await userEvent.click(await waitFor(() => present('[data-settings-pane="user"]')));
    await userEvent.click(await waitFor(() => present('[data-keep-awake]')));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: 'desktop.remember-background',
        params: { enabled: false },
      });
    });
  });

  it('启动恢复关窗策略失败时释放已经取得的唤醒锁', async () => {
    const calls: Call[] = [];
    const invoke = vi.fn(async (command: string, args?: unknown) => {
      if (command === 'desktop_system_state') {
        return { autostart: false, notificationPermission: 'unavailable' };
      }
      if (
        command === 'set_background_enabled' &&
        (args as { enabled?: boolean } | undefined)?.enabled === true
      ) {
        throw new Error('BACKGROUND_COMMIT_FAILED');
      }
      return undefined;
    });
    window.__TAURI_INTERNALS__ = { invoke };
    renderApp(calls, { ...READY['desktop.settings'], keepAwake: true });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('set_keep_awake', { enabled: false });
    });
    expect(calls).toContainEqual({
      method: 'desktop.remember-background',
      params: { enabled: false },
    });
  });
});

/**
 * 找到才返回，找不到就抛——`waitFor` 只有在回调抛错时才会接着等。直接返回
 * `querySelector` 的结果时，元素还没出现就会拿着 `null` 立刻返回。
 */
function present(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) {
    throw new Error(`还没有出现：${selector}`);
  }
  return found;
}
