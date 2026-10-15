import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { connector } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('consumed-slot', '@topos/plugin-mcp.connectors', connector);
  },
});

export default plugin;
