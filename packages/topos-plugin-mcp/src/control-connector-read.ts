import type { PluginControlContext } from '@topos/plugin-node-api';

import { connectorRegistryOf } from './managed-client.js';
import { readMcpConfig } from './manage.js';

export const CONNECTOR_READ_METHOD = 'mcp.connector-read';

export async function readConnector(
  context: PluginControlContext,
  input: Record<string, unknown>,
): Promise<unknown> {
  const owner = context.peerCaller?.id;
  const provider = input.provider;
  const docs = context.runtime?.docs;
  if (owner === undefined || typeof provider !== 'string' || docs === undefined) {
    throw new Error('连接器读取不可用。');
  }
  const connector = connectorRegistryOf(context).ownedBy(provider, owner);
  if (!connector?.read) {
    throw new Error('连接器读取不可用。');
  }
  const config = (await readMcpConfig(docs)).servers.find(
    (server) =>
      connector.definition.serverIds.includes(server.id) &&
      server.transport === 'stdio' &&
      connector.commands.includes(server.command),
  );
  if (!config?.enabled) {
    return connectorReadUnavailable(input, '请先在外部工具设置中配置并启用此连接。');
  }
  if ((await context.capabilities?.isEnabled('mcp')) === false) {
    return connectorReadUnavailable(input, '请先启用外部工具。');
  }
  context.signal?.throwIfAborted();
  return connector.read(config, input, context.signal);
}

function connectorReadUnavailable(input: Record<string, unknown>, message: string) {
  if (input.reportAccessFailure === true) {
    return { accessError: message };
  }
  throw new Error(message);
}
