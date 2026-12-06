import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { CONNECTOR_READ_METHOD, readConnector } from './control-connector-read.js';
import { handleMcpConfigControl, isMcpConfigControl } from './control-config.js';
import { handleMcpConnectorControl, isMcpConnectorControl } from './control-connectors.js';
import {
  handleMcpOAuthControl,
  isMcpOAuthControl,
  MCP_OAUTH_CONTROL_METHODS,
} from './control-oauth.js';
import { handleMcpRuntimeControl, isMcpRuntimeControl } from './control-runtime.js';

export const MCP_CONTROL_METHODS = [
  'mcp.list',
  'mcp.upsert',
  'mcp.remove',
  'mcp.set-enabled',
  'mcp.import',
  'mcp.test',
  'mcp.activate',
  'mcp.connectors',
  'mcp.connector-connect',
  'mcp.connector-status',
  'mcp.connector-cancel',
  'mcp.configure-managed',
  ...MCP_OAUTH_CONTROL_METHODS,
  CONNECTOR_READ_METHOD,
] as const;

async function handleMcpControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === CONNECTOR_READ_METHOD) {
    return readConnector(context, params);
  }
  if (isMcpConfigControl(method)) {
    return handleMcpConfigControl(context, method, params);
  }
  if (isMcpRuntimeControl(method)) {
    return handleMcpRuntimeControl(context, method, params);
  }
  if (isMcpOAuthControl(method)) {
    return handleMcpOAuthControl(context, method, params);
  }
  if (isMcpConnectorControl(method)) {
    return handleMcpConnectorControl(context, method, params);
  }
  throw new Error(`未知 MCP 控制方法：${method}`);
}

/** MCP 管理控制面由插件拥有；平台只校验声明、身份与 surface 会话。 */
export const mcpControl = controlContribution(MCP_CONTROL_METHODS, handleMcpControl);
