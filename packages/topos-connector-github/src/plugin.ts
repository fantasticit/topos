import { createMcpConnectionControl } from '@topos/plugin-mcp/connectors';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { GITHUB_METHODS, githubControl } from './control.js';
import { connector } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const connection = createMcpConnectionControl(connector);
    connection.register(registrar);
    registrar.register('consumed-slot', '@topos/plugin-mcp.connectors', connector);
    for (const method of GITHUB_METHODS) {
      registrar.register('control', method, githubControl);
    }
    registrar.register(
      'surface',
      'repository-items',
      Object.freeze({ entry: 'dist/surface-app/index.html' }),
    );
  },
});

export default plugin;
