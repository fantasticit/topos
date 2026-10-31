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

/** 经宿主写回的每一次外观补丁，按顺序记下，供浏览器用例核对「开关真的写回了」。 */
const applied: unknown[] = [];
(window as unknown as { __appliedAppearancePatches: unknown[] }).__appliedAppearancePatches =
  applied;

const client = {
  call: async (method: string, input?: unknown) => {
    if (method === 'appearance.tokens') {
      return snapshot;
    }
    if (method === 'appearance.applyTheme') {
      const value = input as { appearance: Partial<typeof snapshot.appearance> };
      applied.push(value.appearance);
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
