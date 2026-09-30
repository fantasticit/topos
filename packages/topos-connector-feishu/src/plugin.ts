import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { connector, feishuChannelProvider } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('consumed-slot', '@topos/plugin-mcp.connectors', connector);
    registrar.register(
      'consumed-slot',
      '@topos/plugin-assistant-channels.connectors',
      feishuChannelProvider,
    );
  },
});

export default plugin;
