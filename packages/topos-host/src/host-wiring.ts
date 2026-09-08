import type { ToposHost, HostOptions } from './host.js';
import { wireToolGates } from './tool-gate.js';
import { builtinMcpConnectorPlugins } from './mcp-connectors/builtin.js';
import { connectorState } from './mcp-connectors/state.js';
import type { McpConnectorProvider } from '@topos/plugin-mcp/connectors';
export function wireHostServices(host: ToposHost, options: HostOptions): void {
  const state = connectorState(host);
  const addMcpConnector = (provider: McpConnectorProvider) => {
    const owner = `@topos/connector-${provider.definition.id}`;
    const release = state.registry.register(owner, provider);
    state.releases.set(owner, [...(state.releases.get(owner) ?? []), release]);
  };
  if (options.mcpConnectors) {
    for (const provider of options.mcpConnectors) {
      addMcpConnector(provider);
    }
  } else {
    for (const plugin of builtinMcpConnectorPlugins) {
      plugin.activate({ addMcpConnector });
    }
  }
  wireToolGates(host);
}
