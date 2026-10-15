import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { weixinProvider } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'consumed-slot',
      '@topos/plugin-assistant-channels.connectors',
      weixinProvider,
    );
  },
});

export default plugin;
