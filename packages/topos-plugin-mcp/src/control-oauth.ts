/**
 * 远程 MCP 授权的控制面：`mcp.oauth-authorize` / `-status` / `-cancel` / `-revoke`，参数只有
 * 服务器标识。授权地址由设置页经宿主的公开能力交给系统浏览器打开；令牌从不出现在返回值里。
 */
import type { DocStore } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { readMcpConfig } from './manage.js';
import { McpOAuthFlows, type McpOAuthView } from './oauth-flow.js';
import type { McpHttpServerConfig } from './types.js';
import { mcpControlIntegrationRoot } from './user-scope.js';

export const MCP_OAUTH_CONTROL_METHODS = [
  'mcp.oauth-authorize',
  'mcp.oauth-status',
  'mcp.oauth-cancel',
  'mcp.oauth-revoke',
] as const;

const METHODS = new Set<string>(MCP_OAUTH_CONTROL_METHODS);
const flowsByStore = new WeakMap<DocStore, Map<string, McpOAuthFlows>>();

export function isMcpOAuthControl(method: string): boolean {
  return METHODS.has(method);
}

export async function handleMcpOAuthControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<McpOAuthView> {
  const docs = context.runtime?.docs;
  if (docs === undefined) {
    throw new Error('MCP 配置存储不可用。');
  }
  const server = await httpServerOf(docs, requiredString(params, 'id'));
  const flows = flowsOf(docs, mcpControlIntegrationRoot(context));
  switch (method) {
    case 'mcp.oauth-authorize':
      if ((await context.capabilities?.isEnabled('mcp')) === false) {
        throw new ControlError('CAPABILITY_DISABLED', 'MCP 能力当前已停用。');
      }
      return flows.authorize(server);
    case 'mcp.oauth-cancel':
      return flows.cancel(server);
    case 'mcp.oauth-revoke':
      return flows.revoke(server);
    default:
      return flows.status(server);
  }
}

async function httpServerOf(docs: DocStore, id: string): Promise<McpHttpServerConfig> {
  const server = (await readMcpConfig(docs)).servers.find((item) => item.id === id);
  if (server === undefined) {
    throw new ControlError('MCP_SERVER_NOT_FOUND', `没有 id 为 ${id} 的 MCP 服务器。`, {
      rpcCode: -32602,
    });
  }
  if (server.transport !== 'streamable-http') {
    throw new ControlError('INVALID_PARAMS', '只有远程服务支持授权。', { rpcCode: -32602 });
  }
  return server;
}

/** 授权流程按用户的集成目录各自一份；同一存储、同一目录复用同一份，状态查询才看得见进行中的授权。 */
function flowsOf(docs: DocStore, root: string): McpOAuthFlows {
  let byRoot = flowsByStore.get(docs);
  if (byRoot === undefined) {
    byRoot = new Map();
    flowsByStore.set(docs, byRoot);
  }
  let flows = byRoot.get(root);
  if (flows === undefined) {
    flows = new McpOAuthFlows({ docs, root });
    byRoot.set(root, flows);
  }
  return flows;
}
