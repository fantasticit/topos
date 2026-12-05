import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@/app/App.js';
import { AppOnboarding } from '@/app/onboarding/AppOnboarding.js';
import { createFakeHost } from '@/../test/fake-host.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('退出引导后无模型的普通任务切换仍保持会话视图', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const host = createFakeHost();
  const original = host.call.bind(host);
  const sessions = ['s1', 's2'].map((sessionId) => ({
    sessionId,
    workspaceId: 'main',
    phase: 'idle',
  }));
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
  const exit = await view.findByRole('button', { name: '退出引导' });
  const shell = view.container.querySelector<HTMLElement>('[data-workspace-content]')!;
  expect(shell.hidden).toBe(true);
  expect(shell.hasAttribute('inert')).toBe(true);
  expect(view.queryByRole('navigation')).toBeNull();
  fireEvent.click(exit);
  expect(shell.hidden).toBe(false);
  expect(shell.hasAttribute('inert')).toBe(false);
  for (const session of sessions) {
    const row = await waitFor(() => {
      const row = view.container.querySelector(`[data-session="${session.sessionId}"]`);
      expect(row).not.toBeNull();
      return row!;
    });
    fireEvent.click(row);
    await waitFor(() => expect(host.attached).toContain(session.sessionId));
    act(() => {
      host.emit({ type: 'status', sessionId: session.sessionId, phase: 'idle', pending: [] });
    });
    await waitFor(() =>
      expect(view.container.querySelector('[data-composer-dock="bottom"]')).not.toBeNull(),
    );
    expect(view.container.querySelector('[data-onboarding]')).toBeNull();
    expect(view.container.querySelector('[data-composer-model]')).not.toBeNull();
  }
});

it('已就绪启动不因后续配置缺失自动进入引导', () => {
  const props = {
    bridge: createFakeHost(),
    connected: true,
    bootstrapped: true,
    userName: '核对用户',
    nameSkipped: false,
    workspaces: [{ id: 'main', name: '工作区' }],
    models: [
      {
        id: 'local',
        channelId: 'local',
        channelDisplayName: '本机来源',
        remoteModelId: 'local',
        displayName: '本机模型',
        purpose: 'chat',
        defaults: { purpose: 'chat' },
        references: [],
        inputModalities: ['text' as const],
        outputModalities: ['text' as const],
      },
    ],
    currentModelId: 'local',
    modelChannels: [],
    modelPurposeOptions: [],
    lastError: '',
    dispatchLive: vi.fn(),
  };
  const view = render(<AppOnboarding {...props} />);
  view.rerender(<AppOnboarding {...props} models={[]} currentModelId={null} />);
  expect(view.container.querySelector('[data-onboarding]')).toBeNull();
});
