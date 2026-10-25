import { createRoot } from 'react-dom/client';

import '@/shared/theme/tokens.css';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginSurfaceBridge } from '@/app/routing/plugin-surface-host-types.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';

document.documentElement.dataset.scheme = 'dark';
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';
document.body.style.color = 'hsl(var(--foreground))';

const layout =
  new URLSearchParams(location.search).get('layout') === 'popover' ? 'popover' : 'page';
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
  call: () => new Promise<unknown>(() => undefined),
} as PluginSurfaceBridge;

createRoot(document.getElementById('root')!).render(
  <main
    style={{ width: layout === 'popover' ? 320 : '100%', height: layout === 'popover' ? 64 : 500 }}
  >
    <PluginSurfaceHost active bridge={bridge} surface={surface} />
  </main>,
);
