import type { ToposHost, HostOptions } from './host.js';
import { wireToolGates } from './tool-gate.js';
import { connectorState } from './mcp-connectors/state.js';
import { isMcpConnectorProvider, type McpConnectorProvider } from '@topos/plugin-mcp/connectors';
import { materializePluginSlots } from '@topos/plugin-runtime';

const MCP_CONNECTOR_SLOT = '@topos/plugin-mcp.connectors';

export function wireHostServices(host: ToposHost, options: HostOptions): void {
  const state = connectorState(host);
  const addMcpConnector = (owner: string, provider: McpConnectorProvider) => {
    const release = state.registry.register(owner, provider);
    state.releases.set(owner, [...(state.releases.get(owner) ?? []), release]);
  };
  if (options.mcpConnectors) {
    for (const provider of options.mcpConnectors) {
      addMcpConnector('@topos/host-options', provider);
    }
  } else {
    const slot = materializePluginSlots(host.pluginContributions).find(
      (candidate) => candidate.id === MCP_CONNECTOR_SLOT,
    );
    for (const consumer of slot?.consumers ?? []) {
      if (!isMcpConnectorProvider(consumer.value)) {
        throw new Error(`插件 ${consumer.plugin.id} 注册了无效的 MCP 连接器。`);
      }
      addMcpConnector(consumer.plugin.id, consumer.value);
    }
  }
  wireToolGates(host);
}
