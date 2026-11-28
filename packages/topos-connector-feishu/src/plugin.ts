import { createMcpConnectionControl } from '@topos/plugin-mcp/connectors';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { connector, feishuChannelProvider } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const connection = createMcpConnectionControl(connector);
    connection.register(registrar);
    registrar.register('consumed-slot', '@topos/plugin-mcp.connectors', connector);
    registrar.register(
      'consumed-slot',
      '@topos/plugin-assistant-channels.connectors',
      feishuChannelProvider,
    );
  },
});

export default plugin;
