import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConversationOverlays } from '@/app/composition/ConversationOverlays.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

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
});
