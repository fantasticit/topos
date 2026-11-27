/**
 * 断连冻结按布局区分说明位置（change topos-plugin-surface-retention，UX 断连保留）的真浏览器验收台：
 * 一张页面型界面 + 一张仿输入框卡（上方扩展、框内顶部那一行、工具条浮层），都走真实承载器与
 * 真实的输入框扩展组件。只讲平台协议，不认任何插件；`?scheme=light|dark`。
 */
import { ConfigProvider } from 'antd';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { PluginComposerAddons } from '@/app/composition/PluginComposerAddons.js';
import { PluginComposerToolbar } from '@/app/composition/PluginComposerToolbar.js';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginSurfaceBridge } from '@/app/routing/plugin-surface-host-types.js';
import type { PluginCatalogRow, PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

declare global {
  interface Window {
    frozenLayout?: { disconnect(): void };
  }
}

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const OWNER = '@fixture/frozen-layout';
const HOUR = 3_600_000;

function bridgeOf(): PluginSurfaceBridge {
  return {
    previewOrigin: location.origin,
    call: (method, params) => {
      if (method === 'plugin.surface.open') {
        const id = String(params?.['surfaceId']);
        return Promise.resolve({
          path: `/test/frozen-layout-surface.html?nonce=n-${id}&surface=${id}`,
          nonce: `n-${id}`,
          sessionToken: `t-${id}`,
          generation: 1,
          expiresAt: Date.now() + HOUR,
          execution: 'isolated',
        });
      }
      return Promise.resolve(
        method === 'plugin.surface.renew' ? { expiresAt: Date.now() + HOUR } : {},
      );
    },
  };
}

function addonOf(id: string, extra: Partial<PluginCatalogSurface>): PluginCatalogSurface {
  return {
    pluginId: OWNER,
    pluginState: 'active',
    id,
    title: `合成${id}`,
    icon: 'puzzle',
    slot: 'composer-addon',
    layout: 'inline',
    lifecycle: 'runtime',
    ...extra,
  };
}

const catalog: readonly PluginCatalogRow[] = [
  {
    id: OWNER,
    version: '1.0.0',
    digest: 'sha256:fixture',
    source: 'bundled',
    state: 'active',
    capability: { title: '夹具', description: '验收夹具', icon: null },
    surfaces: [
      addonOf('above', {}),
      addonOf('band', { composerPlacement: 'top' }),
      addonOf('meter', { layout: 'popover' }),
    ],
  },
];

const page: PluginCatalogSurface = {
  ...addonOf('page', {}),
  slot: 'route',
  layout: 'page',
};

const conversation = { sessionId: 's1', title: '验收', pulse: 1, phase: 'idle' };

function Harness() {
  const [bridge, setBridge] = useState<PluginSurfaceBridge | undefined>(bridgeOf);
  useEffect(() => {
    window.frozenLayout = { disconnect: () => setBridge(undefined) };
  }, []);
  return (
    <main style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: 16 }}>
      <div data-fixture-page style={{ height: 200 }}>
        <PluginSurfaceHost active bridge={bridge} surface={page} />
      </div>
      <div data-fixture-composer style={{ marginTop: 120 }}>
        <PluginComposerAddons bridge={bridge} catalog={catalog} placement="above" />
        <div
          style={{
            border: '1px solid hsl(var(--border))',
            borderRadius: 12,
            background: 'hsl(var(--background))',
          }}
        >
          <PluginComposerAddons bridge={bridge} catalog={catalog} placement="top" />
          <textarea
            data-fixture-input
            aria-label="输入"
            style={{
              display: 'block',
              width: '100%',
              height: 64,
              border: 0,
              boxSizing: 'border-box',
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', padding: 4 }}>
            <PluginComposerToolbar bridge={bridge} catalog={catalog} conversation={conversation} />
          </div>
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <Harness />
  </ConfigProvider>,
);
