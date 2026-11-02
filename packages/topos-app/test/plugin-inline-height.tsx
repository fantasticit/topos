import { createRoot } from 'react-dom/client';

import '@/shared/theme/tokens.css';
import { InspectorSections } from '@/app/composition/InspectorSections.js';
import type { PluginInspectorSurface } from '@/features/capabilities/data/plugin-catalog.js';

document.body.style.margin = '0';

const surface: PluginInspectorSurface = {
  pluginId: '@fixture/section-owner',
  pluginState: 'active',
  id: 'fixture-section',
  title: '示例分区',
  icon: 'list',
  slot: 'conversation-inspector',
  layout: 'inline',
  lifecycle: 'runtime',
  order: 1,
  visibleWhen: 'always',
  topics: [],
};

const bridge = {
  previewOrigin: location.origin,
  call: async (method: string) =>
    method === 'plugin.surface.open'
      ? {
          path: '/test/plugin-inline-height-content.html',
          nonce: 'inline-height',
          sessionToken: 'inline-height-token',
          generation: 1,
        }
      : {},
};

createRoot(document.getElementById('root')!).render(
  <main
    style={{ width: 640, height: 480, overflowY: 'auto', padding: 16, boxSizing: 'border-box' }}
  >
    <InspectorSections input={{ surfaces: [surface], bridge }} natives={[]} />
    <button data-following-action="true" type="button" style={{ display: 'block', height: 28 }}>
      后续操作
    </button>
  </main>,
);
