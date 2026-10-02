import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { readMcpConfig } from './manage.js';
import { redactMcpConfig } from './redact.js';

export const MCP_CONTROL_METHODS = ['mcp.list'] as const;

async function handleMcpControl(context: PluginControlContext, method: string): Promise<unknown> {
  const runtime = context.runtime;
  if (runtime === undefined) {
    throw new Error('当前宿主没有提供插件配置存储，无法读取 MCP 服务。');
  }
  if (method === 'mcp.list') {
    return redactMcpConfig(await readMcpConfig(runtime.docs));
  }
  throw new Error(`未知 MCP 控制方法：${method}`);
}

/** MCP 管理控制面由插件拥有；平台只校验声明、身份与 surface 会话。 */
export const mcpControl = controlContribution(MCP_CONTROL_METHODS, handleMcpControl);
