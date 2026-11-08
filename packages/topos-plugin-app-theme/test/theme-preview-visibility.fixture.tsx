import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import type { SurfaceThemePack } from '@/surface/model.js';
import { ThemeCatalog } from '@/surface/theme-catalog.js';
import '@/surface/standalone.css';

const packs: SurfaceThemePack[] = Array.from({ length: 80 }, (_, index) => ({
  id: `user-${String(index)}`,
  name: index === 79 ? `主题 ${'很长的名称'.repeat(24)}` : `主题 ${String(index)}`,
  origin: 'user',
  appearance: 'light',
  hero: `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="gray"/></svg>',
  )}`,
}));

const client: PluginSurfaceClient = {
  call: async () => undefined,
  callControl: async () => undefined,
  subscribe: () => () => undefined,
  report: async () => undefined,
  onInstances: () => () => undefined,
  close: () => undefined,
};

createRoot(document.getElementById('root')!).render(
  <main data-appearance-theme-context="standalone">
    <ThemeCatalog
      client={client}
      current={{
        scheme: 'light',
        font: '',
        typeSize: 14,
        monoFont: '',
        codeSize: 13,
        motion: 'system',
        fontSmoothing: true,
        themeId: '',
      }}
      packs={packs}
      apply={() => undefined}
      install={() => undefined}
      onRemove={() => undefined}
      onError={() => undefined}
    />
  </main>,
);
