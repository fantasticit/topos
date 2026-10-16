/**
 * 就绪自报（平台通用口子 `declares.readiness`，`openspec/changes/topos-plugin-readiness-status`）：
 * 「插件」页列插件时平台调它，把「还差什么」并进卡片的「已启用，但……」。
 *
 * **只读用户级配置，不起任何连接**：判据是「有没有至少一个已启用的服务器」。连不连得上是
 * 每个服务器自己的状态，由配置页的连接测试说；这里要快、要无副作用，列表每次都会问。
 */
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { readMcpConfig } from './manage.js';
import type { McpConfigDoc } from './types.js';

export const MCP_READINESS_METHOD = 'mcp.readiness';

/** 没有任何已启用的服务器时，卡片「已启用，但……」的后半句。 */
export const MCP_NO_ENABLED_SERVER =
  '还没有可用的 MCP 服务，相应的工具不会出现。请在本插件的「配置」中添加 MCP 服务，或启用已添加的服务。';

export type McpReadiness =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

export function mcpReadinessOf(config: McpConfigDoc): McpReadiness {
  return config.servers.some((server) => server.enabled)
    ? { ready: true }
    : { ready: false, needsConfig: MCP_NO_ENABLED_SERVER };
}

async function handleReadiness(context: PluginControlContext): Promise<McpReadiness> {
  if (context.runtime === undefined) {
    // 拿不到配置存储就不知道；抛出去，平台按「不知道」处理，不答一个假的就绪。
    throw new ControlError(
      'PLUGIN_RUNTIME_UNAVAILABLE',
      '当前宿主没有提供插件配置存储，无法检查 MCP 服务配置。',
    );
  }
  return mcpReadinessOf(await readMcpConfig(context.runtime.docs));
}

export const mcpReadinessControl = controlContribution([MCP_READINESS_METHOD], handleReadiness);
