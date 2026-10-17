import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { mcpCliCommand } from './cli-command.js';
import { MCP_CONNECTOR_SLOT } from './connector-slot.js';
import { MCP_CONTROL_METHODS, mcpControl } from './control.js';
import { MCP_READINESS_METHOD, mcpReadinessControl } from './readiness.js';
import { MCP_RUN_CONTRIBUTION, mcpRunContribution } from './run.js';
import { MCP_CONFIG_SURFACE, MCP_SETUP_SURFACE } from './browser.js';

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
    registrar.register('control', MCP_READINESS_METHOD, mcpReadinessControl);
    registrar.register(
      'surface',
      MCP_CONFIG_SURFACE.id,
      Object.freeze({
        definition: MCP_CONFIG_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    registrar.register(
      'surface',
      MCP_SETUP_SURFACE.id,
      Object.freeze({
        definition: MCP_SETUP_SURFACE,
        entry: './surface/setup-standalone.js',
        export: 'mountMcpSetupSurface',
      }),
    );
  },
});

export default plugin;
