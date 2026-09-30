import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { wecomProvider } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'consumed-slot',
      '@topos/plugin-assistant-channels.connectors',
      wecomProvider,
    );
  },
});

export default plugin;
