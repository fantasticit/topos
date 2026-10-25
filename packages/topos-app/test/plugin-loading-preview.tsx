import { createRoot } from 'react-dom/client';

import '@/shared/theme/tokens.css';
import { PluginComposerAddons } from '@/app/composition/PluginComposerAddons.js';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginSurfaceBridge } from '@/app/routing/plugin-surface-host-types.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';

const params = new URLSearchParams(location.search);
document.documentElement.dataset.scheme = params.get('scheme') === 'light' ? 'light' : 'dark';
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';
document.body.style.color = 'hsl(var(--foreground))';

const layout = params.get('layout') === 'popover' ? 'popover' : 'page';
const surface: PluginCatalogSurface = {
  pluginId: '@fixture/unseen-plugin',
  pluginState: 'active',
  id: 'fixture-route',
  title: '夹具页面',
  icon: 'puzzle',
  slot: 'route',
  layout,
  lifecycle: 'runtime',
};
const bridge = {
  previewOrigin: location.origin,
  call: () => {
    document.documentElement.dataset.openAttempts = String(
      Number(document.documentElement.dataset.openAttempts ?? '0') + 1,
    );
    return params.has('error')
      ? Promise.reject(new Error('界面会话不可用'))
      : new Promise<unknown>(() => undefined);
  },
} as PluginSurfaceBridge;
const composerCatalog: readonly PluginCatalogRow[] = [
  {
    id: '@fixture/composer-addon',
    version: '1.0.0',
    digest: 'sha256:fixture',
    source: 'bundled',
    state: 'active',
    capability: { title: '输入区扩展', description: '测试夹具', icon: null },
    surfaces: [{ ...surface, slot: 'composer-addon', layout: 'inline', composerPlacement: 'top' }],
  },
];

createRoot(document.getElementById('root')!).render(
  <main
    style={{ width: layout === 'popover' ? 320 : '100%', height: layout === 'popover' ? 64 : 500 }}
  >
    {params.get('layout') === 'composer' ? (
      <PluginComposerAddons bridge={bridge} catalog={composerCatalog} placement="top" />
    ) : (
      <PluginSurfaceHost active bridge={bridge} surface={surface} />
    )}
  </main>,
);
