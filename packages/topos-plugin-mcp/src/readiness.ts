/**
 * 就绪自报（平台通用口子 `declares.readiness`，`openspec/changes/topos-plugin-readiness-status`）：
 * 「插件」页列插件时平台调它，把「还差什么」并进卡片的「已启用，但……」。
 *
 * **只读用户级配置，不起任何连接**：判据是「添加过服务器，但全部停用了」。一个都没添加是缺省
 * 常态，不提示（`control/rules/ux-design-principles.md`「缺省态不摆标记」）。连不连得上是每个服务器自己
 * 的状态，由配置页的连接测试说；这里要快、要无副作用，列表每次都会问。
 */
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { readMcpConfig } from './manage.js';
import type { McpConfigDoc } from './types.js';

export const MCP_READINESS_METHOD = 'mcp.readiness';

/** 已添加的服务全部停用时，卡片「已启用，但……」的后半句。 */
export const MCP_ALL_SERVERS_DISABLED =
  '已添加的 MCP 服务均已停用，相应的工具不会出现。请在本插件的「配置」中测试并启用需要使用的服务。';

export type McpReadiness =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

export function mcpReadinessOf(config: McpConfigDoc): McpReadiness {
  const allDisabled =
    config.servers.length > 0 && config.servers.every((server) => !server.enabled);
  return allDisabled ? { ready: false, needsConfig: MCP_ALL_SERVERS_DISABLED } : { ready: true };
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
