import { useReducer } from 'react';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { PluginConfigPage } from '@/app/composition/PluginConfigPage.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { pluginCatalogRowsOf, pluginConfigEntries } from '@/features/capabilities/data/index.js';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

const surface: PluginCatalogSurface = {
  pluginId: '@fixture/config',
  pluginState: 'active',
  id: 'settings',
  title: '配置',
  slot: 'settings',
  icon: 'sliders',
  layout: 'page',
  lifecycle: 'runtime',
  execution: 'embedded',
};
function host() {
  let attempt = 0;
  const call = vi.fn(async (method: string) =>
    method === 'plugin.surface.open'
      ? {
          path: `/plugin-surface/${++attempt}/surface.js`,
          nonce: String(attempt),
          sessionToken: String(attempt),
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        }
      : {},
  );
  return { call, previewOrigin: 'http://127.0.0.1:43110' };
}
afterEach(cleanup);
it.each(['import', 'mount'] as const)(
  '保留 %s 原始错误与阶段，重新加载重新申请会话并挂载',
  async (stage) => {
    const error = new Error('fixture failure');
    const captured = vi.fn();
    window.addEventListener('topos-surface-startup-failure', captured);
    const bridge = host();
    let failed = true;
    const loadModule = vi.fn(async () => {
      if (failed && stage === 'import') {
        throw error;
      }
      return {
        mountPluginSurface: async (root: HTMLElement) => {
          if (failed) {
            throw error;
          }
          root.dataset.mounted = 'true';
          return () => {
            delete root.dataset.mounted;
          };
        },
      };
    });
    try {
      const view = render(
        <PluginSurfaceHost active bridge={bridge} surface={surface} loadModule={loadModule} />,
      );
      await waitFor(() => expect(captured).toHaveBeenCalledOnce());
      expect((captured.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({
        stage,
        error,
        surfaceId: surface.id,
      });
      failed = false;
      fireEvent.click(await view.findByRole('button'));
      await waitFor(() => expect(view.container.querySelector('[data-mounted]')).not.toBeNull());
      expect(
        bridge.call.mock.calls.filter(([method]) => method === 'plugin.surface.open'),
      ).toHaveLength(2);
    } finally {
      window.removeEventListener('topos-surface-startup-failure', captured);
    }
  },
);

it('设置目录点击贯穿 reducer、配置页与真实界面宿主，返回后可打开另一个贡献', async () => {
  const catalog = pluginCatalogRowsOf(
    ['first', 'second'].map((id) => ({
      id: `@fixture/${id}`,
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: id, description: '公开配置' },
      surfaces: [
        {
          id: `${id}-settings`,
          title: id,
          icon: 'sliders',
          slot: 'settings',
          layout: 'page',
          lifecycle: 'runtime',
          execution: 'embedded',
          settingsPlacement: 'plugin',
        },
      ],
    })),
  );
  const entries = pluginConfigEntries(catalog, []);
  const mounted = vi.fn();
  const bridge = host();
  const loadModule = async () => ({
    mountPluginSurface: (root: HTMLElement) => {
      const button = document.createElement('button');
      button.dataset.ownerAction = '';
      button.onclick = () =>
        mounted(root.closest('[data-plugin-config-page]')?.getAttribute('data-plugin-config-page'));
      root.append(button);
      return () => root.replaceChildren();
    },
  });
  function Harness() {
    const [state, dispatch] = useReducer(reduceApp, { ...initialState(), overlay: 'settings' });
    const entry = entries.find((item) => item.pluginId === state.pluginConfig?.pluginId);
    return (
      <>
        <AppSettings
          open={state.overlay === 'settings'}
          initialPane="plugins"
          pluginCatalog={catalog}
          pluginConfigs={entries}
          dispatch={dispatch}
        />
        {entry ? (
          <PluginConfigPage
            entry={entry}
            host={{ bridge, loadModule }}
            models={[]}
            onBack={() => dispatch({ type: 'close-plugin-config' })}
          />
        ) : null}
      </>
    );
  }
  const view = render(<Harness />);
  for (const index of [0, 1]) {
    const configure = view.getAllByRole('button', { name: /^设\s*置$/ })[index]!;
    fireEvent.click(configure);
    const button = await waitFor(() => {
      const node = view.baseElement.querySelector<HTMLButtonElement>('[data-owner-action]');
      expect(node).not.toBeNull();
      return node!;
    });
    fireEvent.click(button);
    expect(mounted).toHaveBeenLastCalledWith(entries[index]!.pluginId);
    const shell = button.closest('[data-settings-shell]')!;
    fireEvent.click(shell.querySelector('header button')!);
    await waitFor(() => expect(view.baseElement.querySelector('[data-owner-action]')).toBeNull());
  }
});
