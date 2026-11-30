import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { SurfaceRetentionProvider } from '@/app/routing/surface-retention.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import { conversationOverlaySurfaces } from '@/app/composition/use-root-derivations.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

// 替换模块加载边界，保留真实头部、选择状态、弹窗与 surface 开通协议。
vi.mock('@/app/routing/PluginSurfaceEmbedded.js', () => ({
  PluginSurfaceEmbedded: () => <div data-fixture-surface />,
}));
afterEach(cleanup);

function catalog(state = 'active') {
  return pluginCatalogRowsOf([
    {
      id: '@fixture/observer',
      version: '1',
      digest: 'd',
      source: 'bundled',
      state,
      capability: { title: '观察面', description: '' },
      surfaces: ['more', undefined, 'related'].map((conversationMenu, index) => ({
        id: `observer-${index}`,
        title: `观察面${index}`,
        icon: 'pulse',
        slot: 'conversation-overlay',
        layout: 'panel',
        lifecycle: 'runtime',
        execution: 'embedded',
        conversationMenu,
      })),
    },
  ]);
}
function harness(rows = catalog()) {
  const call = vi.fn(async (method: string) =>
    method === 'plugin.surface.open'
      ? {
          path: '/plugin-surface/token/dist/embedded.js',
          nonce: 'n',
          sessionToken: 't',
          generation: 1,
          expiresAt: Date.now() + 300_000,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        }
      : {},
  );
  const bridge: HostBridge = {
    previewOrigin: 'http://127.0.0.1:43110',
    call,
    subscribe: () => () => {},
    closed: new Promise<void>(() => {}),
    attach: vi.fn(),
    close: vi.fn(),
  };
  const view = render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <SurfaceRetentionProvider>
        <ConversationWorkspace
          composerPlacement="transcript"
          userName="我"
          current={undefined}
          transcript={{ rows: [], lastSeq: 0, seen: new Set() }}
          files={[]}
          filesOmitted={0}
          fileActions={{
            canReveal: () => false,
            reveal: async () => undefined,
            readOriginal: async () => undefined,
            canDownloadOriginal: () => false,
          }}
          route="transcript"
          sessionId="session-current"
          workspace={{ id: 'w', name: '工作区' }}
          management={null}
          composer={null}
          error={null}
          header={({ inspectorOpen, onToggleInspector }) => (
            <AppWorkbar
              route="transcript"
              connected
              threadId="session-current"
              hideTaskTools
              inspectorOpen={inspectorOpen}
              onToggleInspector={onToggleInspector}
            />
          )}
          overlays={{ catalog: rows, surfaces: conversationOverlaySurfaces(rows, false), bridge }}
          view={{
            visiblePreview: null,
            visiblePending: null,
            visiblePage: null,
            dismissPagePreview: vi.fn(),
            pane: null,
            setPane: vi.fn(),
            openTranscriptArtifact: vi.fn(),
            openFileEntry: vi.fn(),
            setTranscriptPreview: vi.fn(),
          }}
          onOpenWorkspaceFiles={vi.fn()}
        />
      </SurfaceRetentionProvider>
    </ConfigProvider>,
  );
  return { ...view, call };
}
it('每个公开观察面从头部直接打开，按当前会话开通，关闭归焦入口', async () => {
  const user = userEvent.setup();
  const { container, call } = harness();
  const entries = container.querySelectorAll<HTMLButtonElement>(
    '[data-conversation-overlay-entry]',
  );
  expect(entries).toHaveLength(3);
  for (const entry of entries) {
    await user.click(entry);
    expect(await screen.findByRole('dialog')).toBeDefined();
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'plugin.surface.open',
        expect.objectContaining({
          pluginId: '@fixture/observer',
          surfaceId: entry.dataset.conversationOverlayEntry,
        }),
      ),
    );
    await user.click(
      screen.getByRole('dialog').querySelector<HTMLButtonElement>('.ant-modal-close')!,
    );
    await waitFor(() => expect(document.activeElement).toBe(entry));
  }
});
it.each(['disabled', 'absent'])('停用或未安装的贡献不产生头部入口：%s', (state) => {
  const { container, call } = harness(state === 'absent' ? [] : catalog(state));
  expect(container.querySelectorAll('[data-conversation-overlay-entry]')).toHaveLength(0);
  expect(call).not.toHaveBeenCalledWith('plugin.surface.open', expect.anything());
});

it('键盘可从头部打开并通过关闭按钮返回同一入口', async () => {
  const user = userEvent.setup();
  const { container } = harness();
  const entry = container.querySelector<HTMLButtonElement>('[data-conversation-overlay-entry]')!;
  entry.focus();
  await user.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog');
  await user.unhover(entry);
  dialog.querySelector<HTMLButtonElement>('.ant-modal-close')!.focus();
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  await user.keyboard('{Enter}');
  await waitFor(() => expect(document.activeElement).toBe(entry));
});
