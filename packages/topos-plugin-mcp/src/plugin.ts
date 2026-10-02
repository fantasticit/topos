import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { mcpCliCommand } from './cli-command.js';

export const MCP_CONNECTOR_SLOT = '@topos/plugin-mcp.connectors';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'provided-slot',
      MCP_CONNECTOR_SLOT,
      Object.freeze({ cardinality: 'many', scope: 'process' }),
    );
    registrar.register('cli-command', 'mcp', mcpCliCommand);
  },
});

export default plugin;
