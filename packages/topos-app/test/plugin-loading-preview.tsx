import { createRoot } from 'react-dom/client';

import '@/shared/theme/tokens.css';
import { PluginComposerAddons } from '@/app/composition/PluginComposerAddons.js';
import routeStyles from '@/app/composition/workspace-routes.module.css';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import layoutStyles from '@/shared/ui/layout.module.css';
import type { PluginSurfaceBridge } from '@/app/routing/plugin-surface-host-types.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';

const params = new URLSearchParams(location.search);
document.documentElement.dataset.scheme = params.get('scheme') === 'light' ? 'light' : 'dark';
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';
document.body.style.color = 'hsl(var(--foreground))';

const requestedLayout = params.get('layout');
const layout =
  requestedLayout === 'popover' || requestedLayout === 'workspace' ? requestedLayout : 'page';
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
    if (params.has('ready')) {
      return Promise.resolve({
        path: '/test/plugin-route-height-surface.html',
        nonce: 'route-height',
        sessionToken: 'route-height-token',
        generation: 1,
      });
    }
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

const surfaceContent =
  params.get('layout') === 'composer' ? (
    <PluginComposerAddons bridge={bridge} catalog={composerCatalog} placement="top" />
  ) : (
    <PluginSurfaceHost active bridge={bridge} surface={surface} />
  );

createRoot(document.getElementById('root')!).render(
  params.has('route') ? (
    <div
      className={layoutStyles.main}
      style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}
    >
      <div className={layoutStyles.workArea}>
        <div className={layoutStyles.conversationColumn}>
          <div className={layoutStyles.stage}>
            <div
              className={`${layoutStyles.body} ${layout === 'workspace' ? layoutStyles.bodyWorkbench : ''}`}
              data-scroll-pane="true"
            >
              <div className={routeStyles.retainedRoute}>{surfaceContent}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  ) : (
    <main
      style={{
        width: layout === 'popover' ? 320 : '100%',
        height: layout === 'popover' ? 64 : 500,
      }}
    >
      {surfaceContent}
    </main>
  ),
);
