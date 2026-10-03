import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { mcpCliCommand } from './cli-command.js';
import { MCP_CONNECTOR_SLOT } from './connector-slot.js';
import { MCP_CONTROL_METHODS, mcpControl } from './control.js';
import { MCP_RUN_CONTRIBUTION, mcpRunContribution } from './run.js';

export { MCP_CONNECTOR_SLOT } from './connector-slot.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'provided-slot',
      MCP_CONNECTOR_SLOT,
      Object.freeze({ cardinality: 'many', scope: 'process' }),
    );
    registrar.register('cli-command', 'mcp', mcpCliCommand);
    registrar.register('run', MCP_RUN_CONTRIBUTION, mcpRunContribution);
    for (const method of MCP_CONTROL_METHODS) {
      registrar.register('control', method, mcpControl);
    }
  },
});

export default plugin;
