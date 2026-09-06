import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import type { HostBridge } from '@/host-bridge.js';
import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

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
    clientNotifications: true,
  },
};

function renderApp(calls: Call[]) {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  const bridge = {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      calls.push({ method, params });
      return method in READY ? READY[method as keyof typeof READY] : inner(method, params);
    },
  } as unknown as HostBridge;
  render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
}

describe('桌面偏好接线', () => {
  it('从宿主灌回偏好，并用各自的 RPC 保存修改', async () => {
    const calls: Call[] = [];
    renderApp(calls);

    await userEvent.click(
      await waitFor(() => document.querySelector('[data-settings-pane="user"]') as HTMLElement),
    );
    const keepAwake = await waitFor(
      () => document.querySelector('[data-keep-awake]') as HTMLElement,
    );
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
});
