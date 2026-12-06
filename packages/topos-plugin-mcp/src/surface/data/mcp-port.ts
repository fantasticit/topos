import { type McpPort } from '@/surface/model/mcp-port.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import {
  activateMcp,
  importMcp,
  loadMcp,
  oauthMcp,
  removeMcp,
  setMcpEnabled,
  testMcp,
  upsertMcp,
} from '@/surface/data/mcp-commands.js';
export function createMcpPort(client: PluginSurfaceClient): McpPort {
  return {
    openExternal: (url) => client.call('external.open', { url }),
    listConnectors: () =>
      client.callControl('mcp.connectors') as ReturnType<NonNullable<McpPort['listConnectors']>>,
    connectConnector: (provider) =>
      client.callControl('mcp.connector-connect', { provider }) as ReturnType<
        NonNullable<McpPort['connectConnector']>
      >,
    connectorStatus: (provider) =>
      client.callControl('mcp.connector-status', { provider }) as ReturnType<
        NonNullable<McpPort['connectorStatus']>
      >,
    cancelConnector: (provider, id) => client.callControl('mcp.connector-cancel', { provider, id }),
    configureManaged: (provider, fields) =>
      client.callControl('mcp.configure-managed', { provider, fields }),
    oauth: (command, id) => oauthMcp(client, command, id),
    load: () => loadMcp(client),
    upsert: (server) => upsertMcp(client, server),
    remove: (id) => removeMcp(client, id),
    setEnabled: (id, enabled) => setMcpEnabled(client, id, enabled),
    test: (id) => testMcp(client, id),
    activate: (id) => activateMcp(client, id),
    import: (document, replace) => importMcp(client, document, replace),
  };
}
