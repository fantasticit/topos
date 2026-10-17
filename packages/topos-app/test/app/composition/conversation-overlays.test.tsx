import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConversationOverlays } from '@/app/composition/ConversationOverlays.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import {
  connectSurface,
  requestDismiss,
  restoreMessageChannel,
  useTestMessageChannel,
} from '@/../test/fixtures/surface-port';

afterEach(() => {
  cleanup();
  restoreMessageChannel();
});

const surface: PluginCatalogSurface = {
  pluginId: '@fixture/observer',
  pluginState: 'active',
  id: 'records',
  title: '运行记录',
  icon: 'pulse',
  slot: 'conversation-overlay',
  layout: 'panel',
  lifecycle: 'runtime',
};

function bridgeOf(call: HostBridge['call']): HostBridge {
  return {
    previewOrigin: 'http://127.0.0.1:43110',
    call,
    attach() {},
    subscribe: () => () => {},
    close() {},
    closed: new Promise(() => undefined),
  };
}

describe('目录声明的会话观察面', () => {
  it('未选中时不签发界面会话，选中后以弹窗承载且不替换对话', async () => {
    const call = vi.fn(async () => ({
      path: '/plugin-surface/opaque/dist/index.html',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      generation: 1,
    }));
    const onClose = vi.fn();
    const props = {
      bridge: bridgeOf(call),
      conversation: { sessionId: 'session-1', title: '第一问', pulse: 1 },
      onClose,
    } as const;
    const view = render(
      <ConversationOverlays {...props}>
        <div data-conversation-content="true" />
      </ConversationOverlays>,
    );

    expect(call).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: /^运行记录/ })).toBeNull();
    view.rerender(
      <ConversationOverlays {...props} surface={surface}>
        <div data-conversation-content="true" />
      </ConversationOverlays>,
    );

    expect(await screen.findByRole('dialog', { name: /^运行记录/ })).not.toBeNull();
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('plugin.surface.open', {
        pluginId: '@fixture/observer',
        surfaceId: 'records',
      }),
    );
    expect(document.querySelector('[data-conversation-content]')).not.toBeNull();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('焦点在观察面界面里按 Esc（界面未认领）：弹窗收起，焦点回到入口', async () => {
    useTestMessageChannel();
    const call = vi.fn(async () => ({
      path: '/plugin-surface/opaque/dist/index.html',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      generation: 1,
    }));
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <ConversationOverlays
          bridge={bridgeOf(call)}
          conversation={{ sessionId: 'session-1', title: '第一问', pulse: 1 }}
          onClose={() => setOpen(false)}
          surface={open ? surface : undefined}
        >
          <button type="button" onClick={() => setOpen(true)}>
            打开运行记录
          </button>
        </ConversationOverlays>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole('button', { name: '打开运行记录' });
    opener.focus();
    fireEvent.click(opener);
    expect(await screen.findByRole('dialog', { name: /^运行记录/ })).not.toBeNull();
    const port = await connectSurface('records', { nonce: 'surface-nonce', generation: 1 });
    await requestDismiss(port, 'r1');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^运行记录/ })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it('轨迹界面上报短内容高度时收敛弹窗', async () => {
    useTestMessageChannel();
    const call = vi.fn(async () => ({
      path: '/plugin-surface/opaque/dist/index.html',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      generation: 1,
    }));
    render(
      <ConversationOverlays
        bridge={bridgeOf(call)}
        conversation={{ sessionId: 'session-1', title: '第一问', pulse: 1 }}
        onClose={() => undefined}
        surface={{ ...surface, pluginId: '@topos/plugin-trajectory' }}
      >
        <div />
      </ConversationOverlays>,
    );
    const port = await connectSurface('records', { nonce: 'surface-nonce', generation: 1 });
    port.postMessage({
      kind: 'topos.surface.request',
      requestId: 'height-1',
      capability: 'surface.report',
      input: { height: 200 },
    });
    await waitFor(() =>
      expect(document.querySelector('.ant-modal')?.getAttribute('style')).toContain(
        '--trajectory-dialog-height: 280px',
      ),
    );
  });

  it('本机程序授权由宿主弹窗展示路径与摘要，确认后才写授权账本', async () => {
    useTestMessageChannel();
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.process-grants.preview') {
        return {
          token: 'grant-token',
          offers: [
            {
              path: '/usr/local/bin/worker',
              sha256: `sha256:${'a'.repeat(64)}`,
              cwdKinds: ['workspace'],
              network: true,
              alreadyGranted: false,
            },
          ],
        };
      }
      if (method === 'plugin.process-grants.confirm') {
        return { accepted: true };
      }
      return {
        path: '/plugin-surface/opaque/dist/index.html',
        nonce: 'surface-nonce',
        sessionToken: 'surface-session',
        generation: 1,
      };
    });
    render(
      <ConversationOverlays
        bridge={bridgeOf(call)}
        conversation={{ sessionId: 'session-1', title: '第一问', pulse: 1 }}
        onClose={() => undefined}
        surface={{ ...surface, pluginId: '@fixture/worker' }}
      >
        <div />
      </ConversationOverlays>,
    );
    const port = await connectSurface('records', { nonce: 'surface-nonce', generation: 1 });
    port.postMessage({
      kind: 'topos.surface.request',
      requestId: 'grant-1',
      capability: 'process-grants.authorize',
      input: { requests: [{ requestId: 'check', executableId: 'worker', command: 'worker' }] },
    });
    expect(await screen.findByText('授权本机程序')).not.toBeNull();
    expect(screen.getByText('/usr/local/bin/worker')).not.toBeNull();
    expect(call).not.toHaveBeenCalledWith('plugin.process-grants.confirm', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: '授权运行' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('plugin.process-grants.confirm', { token: 'grant-token' }),
    );
  });
});
