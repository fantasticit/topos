import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { mountAutomationSurface } from '@/surface/standalone.js';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.documentElement.style.colorScheme = scheme;

const client = {
  call: async (method: string) =>
    method === 'appearance.tokens' ? { appearance: { scheme } } : {},
  callControl: async () => ({ tasks: [], scheduler: {} }),
  subscribe: () => () => undefined,
  report: async () => undefined,
  onInstances: () => () => undefined,
  close: () => undefined,
} satisfies PluginSurfaceClient;

const root = document.getElementById('root');
if (root !== null) {
  void mountAutomationSurface(root, client).then(() => {
    root.dataset['ready'] = 'true';
  });
}
