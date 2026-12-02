import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { SurfaceRetentionProvider } from '@/app/routing/surface-retention.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import { conversationOverlaySurfaces } from '@/app/composition/use-root-derivations.js';
import manifest from '../../../../../packages/topos-plugin-trajectory/package.json';
import type { HostBridge } from '@/platform/host/host-bridge.js';

// 只替换动态模块加载器：真实轨迹组件、嵌入客户端与平台请求分发全部参与。
vi.mock('@/app/routing/PluginSurfaceEmbedded.js', async (original) => {
  const actual = await original<typeof import('@/app/routing/PluginSurfaceEmbedded.js')>();
  const { mountTrajectorySurface } =
    await import('../../../../../packages/topos-plugin-trajectory/src/surface/standalone.js');
  const loadModule = async () => ({ mountPluginSurface: mountTrajectorySurface });
  return {
    PluginSurfaceEmbedded: (props: React.ComponentProps<typeof actual.PluginSurfaceEmbedded>) => (
      <actual.PluginSurfaceEmbedded {...props} loadModule={loadModule} />
    ),
  };
});
afterEach(cleanup);

function catalog(state = 'active') {
  return pluginCatalogRowsOf([
    {
      id: manifest.name,
      version: manifest.version,
      digest: 'd',
      source: 'bundled',
      state,
      capability: manifest.toposPlugin.capability,
      surfaces: manifest.toposPlugin.declares.surfaces,
    },
  ]);
}
function harness(rows = catalog()) {
  const responses: Record<string, () => unknown> = {
    'plugin.surface.open': () => ({
      path: '/plugin-surface/token/dist/embedded.js',
      nonce: 'n',
      sessionToken: 't',
      generation: 1,
      expiresAt: Date.now() + 300_000,
      execution: 'embedded',
      exportName: 'mountPluginSurface',
    }),
    'session.replay': () => ({
      events: 2,
      runs: [
        {
          runId: 'run-r27d',
          status: 'ok',
          turns: 1,
          steps: 1,
          durationMs: 90,
          warnings: [],
          entries: [
            {
              kind: 'assistant',
              seq: 2,
              at: 1100,
              durationMs: 90,
              text: '当前对话验收记录',
              toolCalls: [],
            },
          ],
        },
      ],
    }),
  };
  const call = vi.fn(async (method: string) => responses[method]?.() ?? {});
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
  expect(entries).toHaveLength(1);
  for (const entry of entries) {
    await user.click(entry);
    expect(await screen.findByRole('dialog')).toBeDefined();
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'plugin.surface.open',
        expect.objectContaining({
          pluginId: manifest.name,
          surfaceId: entry.dataset.conversationOverlayEntry,
        }),
      ),
    );
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('session.replay', { sessionId: 'session-current' }),
    );
    await waitFor(() => expect(document.querySelector('[data-trajectory-ledger]')).not.toBeNull());
    expect(document.querySelectorAll('[data-trajectory-pane]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-trajectory-ledger] [data-lane]')).toHaveLength(1);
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
