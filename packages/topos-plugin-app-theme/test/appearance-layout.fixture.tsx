import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { mountAppearanceSurface } from '@/surface/standalone.js';

const snapshot = {
  translucencyAvailable: new URLSearchParams(location.search).has('native-material'),
  appearance: {
    scheme: 'light',
    schemePreference: 'light',
    font: 'system-ui',
    typeSize: 14,
    monoFont: 'monospace',
    codeSize: 13,
    motion: 'system',
    fontSmoothing: true,
    themeId: 'clear',
  },
  themePacks: [
    {
      id: 'clear',
      name: '清晰',
      origin: 'native',
      appearance: 'light',
      colors: { surface: '#FFFFFF', text: '#202024', secondary: '#E8E8EC' },
    },
  ],
};

const client = {
  call: async (method: string, input?: unknown) => {
    if (method === 'appearance.tokens') {
      return snapshot;
    }
    if (method === 'appearance.applyTheme') {
      const value = input as { appearance: Partial<typeof snapshot.appearance> };
      snapshot.appearance = { ...snapshot.appearance, ...value.appearance };
      document.documentElement.dataset.scheme = snapshot.appearance.scheme;
    }
    return undefined;
  },
  callControl: async () => undefined,
  subscribe: () => () => undefined,
  report: async () => undefined,
  onInstances: () => () => undefined,
  close: () => undefined,
} as PluginSurfaceClient;

void mountAppearanceSurface(document.getElementById('root')!, client, false);
