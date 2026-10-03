import { type McpPort } from '@/features/mcp/model/mcp-port.js';

import {
  activateMcp,
  importMcp,
  loadMcp,
  removeMcp,
  setMcpEnabled,
  testMcp,
  upsertMcp,
} from '@/features/mcp/data/mcp-commands.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';

export function createMcpPort(
  bridge: HostBridge | undefined,
  capabilities: readonly CapabilityRow[],
): McpPort | undefined {
  const enabled = capabilities.some((capability) => capability.id === 'mcp' && capability.enabled);
  return bridge === undefined || !enabled
    ? undefined
    : {
        listConnectors: () =>
          callPluginControl(bridge, 'mcp.connectors') as ReturnType<
            NonNullable<McpPort['listConnectors']>
          >,
        connectConnector: (provider) =>
          callPluginControl(bridge, 'mcp.connector-connect', { provider }) as ReturnType<
            NonNullable<McpPort['connectConnector']>
          >,
        connectorStatus: (provider) =>
          callPluginControl(bridge, 'mcp.connector-status', { provider }) as ReturnType<
            NonNullable<McpPort['connectorStatus']>
          >,
        cancelConnector: (provider, id) =>
          callPluginControl(bridge, 'mcp.connector-cancel', { provider, id }),
        configureManaged: (provider, fields) =>
          callPluginControl(bridge, 'mcp.configure-managed', { provider, fields }),
        load: () => loadMcp(bridge),
        upsert: (server) => upsertMcp(bridge, server),
        remove: (id) => removeMcp(bridge, id),
        setEnabled: (id, enabled) => setMcpEnabled(bridge, id, enabled),
        test: (id) => testMcp(bridge, id),
        activate: (id) => activateMcp(bridge, id),
        import: (document, replace) => importMcp(bridge, document, replace),
      };
}
