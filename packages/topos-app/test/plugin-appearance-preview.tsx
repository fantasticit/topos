import { createRoot } from 'react-dom/client';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';

const surface = {
  pluginId: '@fixture/appearance',
  pluginState: 'active' as const,
  id: 'fixture-appearance',
  title: '外观夹具',
  icon: 'puzzle',
  slot: 'route' as const,
  layout: 'page' as const,
  lifecycle: 'runtime' as const,
  visibleWhen: 'always' as const,
};
const bridge = {
  previewOrigin: location.origin,
  async call(method: string) {
    if (method === 'plugin.surface.open') {
      const documentName = new URLSearchParams(location.search).has('react')
        ? 'plugin-appearance-react-surface.html'
        : 'plugin-appearance-surface.html';
      return {
        path: `/test/${documentName}?nonce=appearance-nonce&generation=1`,
        nonce: 'appearance-nonce',
        sessionToken: 'appearance-session',
        generation: 1,
      };
    }
    return {};
  },
};

createRoot(document.getElementById('root')!).render(
  <PluginSurfaceHost
    active
    bridge={new URLSearchParams(location.search).has('no-bridge') ? undefined : bridge}
    surface={surface}
  />,
);
