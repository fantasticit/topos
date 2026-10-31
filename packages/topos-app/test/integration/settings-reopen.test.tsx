/**
 * S3：关闭整个设置弹窗后重新打开（`topos-windows-material-plugin-return` v3）。
 *
 * 穿过真实的 `App`——设置外壳挂在哪个作用域由 `AppWorkspace` 决定，只测 `AppSettings`
 * 抓不到「关闭即卸载」那一处。插件是合成夹具，平台不认识它。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import {
  connectSurface,
  restoreMessageChannel,
  useTestMessageChannel,
  type TestPort,
} from '@/../test/fixtures/surface-port';

import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
  restoreMessageChannel();
  delete document.documentElement.dataset['scheme'];
});

const PANE = 'plugin:fixture.alpha:alpha-settings';
const SURFACE = 'alpha-settings';

const FIXTURE_PLUGIN = {
  id: 'fixture.alpha',
  version: '0.0.1',
  digest: 'fixture:alpha',
  source: 'bundled',
  state: 'active',
  capability: { title: '甲', description: '夹具', icon: null },
  surfaces: [
    {
      id: SURFACE,
      title: '甲能力',
      icon: 'gear',
      slot: 'settings',
      layout: 'panel',
      lifecycle: 'runtime',
      settingsPlacement: 'pane',
      settingsGroup: 'model',
      description: '甲能力的一行说明',
    },
  ],
};

/** `renewal`：这条连接上的宿主是否还认得此前签发的界面会话（没重启 / 已重启）。 */
function hostWithPane(renewal: 'renew' | 'reject' = 'renew'): ReturnType<typeof createFakeHost> {
  const bridge = createFakeHost();
  Object.defineProperty(bridge, 'previewOrigin', { value: 'http://127.0.0.1:43110' });
  const inner = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'plugin.list') {
      return [FIXTURE_PLUGIN];
    }
    if (method === 'plugin.surface.open') {
      bridge.calls.push({ method });
      return {
        path: '/plugin-surface/opaque/dist/settings.html',
        nonce: 'settings-nonce',
        sessionToken: 'settings-session',
        generation: 1,
      };
    }
    if (method === 'plugin.surface.renew') {
      bridge.calls.push({ method });
      if (renewal === 'reject') {
        throw Object.assign(new Error('rejected'), {
          data: { code: 'PLUGIN_SURFACE_RENEWAL_REJECTED', reason: 'unknown' },
        });
      }
      return { expiresAt: Date.now() + 300_000 };
    }
    if (method === 'desktop.settings') {
      return { displayName: '使用者', nameSkipped: true };
    }
    return inner(method, params);
  };
  return bridge;
}

const opens = (bridge: ReturnType<typeof createFakeHost>) =>
  bridge.calls.filter((call) => call.method === 'plugin.surface.open').length;

const query = (selector: string) => document.querySelector<HTMLElement>(selector);

async function openSettings(): Promise<void> {
  const button = await waitFor(() => {
    const found = query('[data-open-settings]');
    expect(found).not.toBeNull();
    return found!;
  });
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(query(`[data-settings-pane="${PANE}"]`)).not.toBeNull());
}

function closeSettings(): void {
  fireEvent.click(query('[data-close-settings]') as HTMLElement);
}

function settingsOpen(): boolean {
  const overlay = query('[data-overlay="settings"]');
  return overlay !== null && overlay.closest('[inert]') === null;
}

/** 进入插件那一格并完成握手与加载，返回 iframe 与界面一侧的端口。 */
async function readyPane(): Promise<{ frame: HTMLIFrameElement; port: TestPort }> {
  fireEvent.click(query(`[data-settings-pane="${PANE}"]`) as HTMLElement);
  const port = await connectSurface(SURFACE, { nonce: 'settings-nonce', generation: 1 });
  const frame = query(`iframe[data-plugin-surface="${SURFACE}"]`) as HTMLIFrameElement;
  fireEvent.load(frame);
  await waitFor(() =>
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('true'),
  );
  return { frame, port };
}

function renderApp(bridge: HostBridge) {
  return render(<App bridge={bridge} initial={initialState()} />);
}

describe('关闭整个设置弹窗后重新打开', () => {
  it('插件栏目仍是同一个已就绪的 iframe，不再打开会话，也不出现加载占位', async () => {
    useTestMessageChannel();
    const bridge = hostWithPane();
    renderApp(bridge);
    await openSettings();
    const { frame } = await readyPane();
    expect(opens(bridge)).toBe(1);

    closeSettings();
    await waitFor(() => expect(settingsOpen()).toBe(false));
    expect(frame.isConnected).toBe(true);

    await openSettings();
    fireEvent.click(query(`[data-settings-pane="${PANE}"]`) as HTMLElement);
    expect(query(`iframe[data-plugin-surface="${SURFACE}"]`)).toBe(frame);
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('true');
    expect(query('[data-surface-state="loading"]')).toBeNull();
    expect(opens(bridge)).toBe(1);
  });

  it('关闭期间保留的页面退出键盘导航与读屏，焦点回到打开设置的那枚按钮', async () => {
    useTestMessageChannel();
    renderApp(hostWithPane());
    await openSettings();
    const trigger = query('[data-open-settings]');
    const { frame } = await readyPane();

    closeSettings();
    await waitFor(() => expect(settingsOpen()).toBe(false));
    expect(frame.closest('[hidden]')).not.toBeNull();
    expect(frame.closest('[inert]')).not.toBeNull();
    expect(query('[data-overlay="settings"]')?.closest('[inert]')).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('重开落在缺省栏目，不沿用上次停留的那一格；平台自有栏目关闭时不画、重开重新取数', async () => {
    useTestMessageChannel();
    const bridge = hostWithPane();
    renderApp(bridge);
    await openSettings();
    await readyPane();
    const stats = () => bridge.calls.filter((call) => call.method === 'stats.overview').length;
    fireEvent.click(query('[data-settings-pane="profile"]') as HTMLElement);
    await waitFor(() => expect(stats()).toBe(1));

    closeSettings();
    await waitFor(() => expect(settingsOpen()).toBe(false));
    // 关闭期间右栏只剩隐藏的插件保留层：平台自有栏目已卸载。
    const content = Array.from(query('[data-settings-scroll]')?.children ?? []);
    expect(content.length).toBeGreaterThan(0);
    expect(content.every((child) => child.hasAttribute('hidden'))).toBe(true);

    await openSettings();
    expect(query('[data-settings-pane="user"]')?.getAttribute('data-active')).toBe('true');
    expect(query(`[data-settings-pane="${PANE}"]`)?.getAttribute('data-active')).toBe('false');
    fireEvent.click(query('[data-settings-pane="profile"]') as HTMLElement);
    await waitFor(() => expect(stats()).toBe(2));
  });

  it('关闭期间改了外观，重开后界面收到的是改后的外观', async () => {
    useTestMessageChannel();
    renderApp(hostWithPane());
    await openSettings();
    const { port } = await readyPane();
    const pushes: unknown[] = [];
    port.onmessage = (event) => {
      pushes.push(event.data);
    };

    closeSettings();
    await waitFor(() => expect(settingsOpen()).toBe(false));
    await act(async () => {
      document.documentElement.dataset['scheme'] = 'dark';
      await Promise.resolve();
    });

    await openSettings();
    fireEvent.click(query(`[data-settings-pane="${PANE}"]`) as HTMLElement);
    await waitFor(() => {
      const last = pushes
        .filter(
          (push): push is { kind: string; scheme: string } =>
            (push as { kind?: unknown }).kind === 'topos.surface.appearance',
        )
        .at(-1);
      expect(last?.scheme).toBe('dark');
    });
  });

  it('后台服务重连而宿主没重启：经新连接续期同一会话，重开仍是同一个 iframe，不再打开会话', async () => {
    useTestMessageChannel();
    const first = hostWithPane();
    const view = renderApp(first);
    await openSettings();
    const { frame } = await readyPane();
    closeSettings();
    await waitFor(() => expect(settingsOpen()).toBe(false));

    const second = hostWithPane('renew');
    view.rerender(<App bridge={second} initial={initialState()} />);
    await waitFor(() =>
      expect(second.calls.some((call) => call.method === 'plugin.surface.renew')).toBe(true),
    );

    await openSettings();
    fireEvent.click(query(`[data-settings-pane="${PANE}"]`) as HTMLElement);
    expect(query(`iframe[data-plugin-surface="${SURFACE}"]`)).toBe(frame);
    expect(frame.isConnected).toBe(true);
    expect(opens(second)).toBe(0);
    expect(opens(first)).toBe(1);
  });

  it('后台服务重连且宿主已重启（续期被拒）：隐藏的页面作废，重开进入时在新连接上重新打开', async () => {
    useTestMessageChannel();
    const first = hostWithPane();
    const view = renderApp(first);
    await openSettings();
    const { frame } = await readyPane();
    closeSettings();
    await waitFor(() => expect(settingsOpen()).toBe(false));

    const second = hostWithPane('reject');
    view.rerender(<App bridge={second} initial={initialState()} />);
    await waitFor(() => expect(frame.isConnected).toBe(false));
    // 关闭期间不在新连接上悄悄重开：只有用户再次进入那一格才打开。
    expect(opens(second)).toBe(0);

    await openSettings();
    fireEvent.click(query(`[data-settings-pane="${PANE}"]`) as HTMLElement);
    await waitFor(() => expect(opens(second)).toBe(1));
    expect(query(`iframe[data-plugin-surface="${SURFACE}"]`)).not.toBe(frame);
    expect(opens(first)).toBe(1);
  });
});
