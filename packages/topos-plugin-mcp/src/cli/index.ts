import type { PluginCliCommand } from '@topos/core';
import { parseMcpArgs } from './mcp-args.js';
import { mcpCommand } from './command.js';
export { mcpCommand } from './command.js';
export type { McpArgs } from './mcp-args.js';

export const MCP_CLI_COMMAND: PluginCliCommand = {
  name: 'mcp',
  summary: '管理 MCP 服务器',
  usage: [
    '  topos mcp list                列出用户级 MCP 服务器（秘密只显示来源，不显示值）',
    '  topos mcp add|update <id>     新增或更新服务器；新增与连接配置变更后均保持停用',
    '    --command <程序> [--arg <值>] [--cwd <绝对路径>]',
    '    --url <URL> [--allow-insecure-http]',
    '    --env NAME=ENV_NAME         stdio 环境变量引用，可重复',
    '    --header NAME=ENV_NAME      HTTP 请求头的环境变量引用，可重复',
    '    --bearer-env ENV_NAME       Bearer 的环境变量引用',
    '    --secret bearer|env:NAME|header:NAME',
    '                                秘密值不进入 argv：终端内遮罩读取，非交互时逐行读标准输入',
    '  topos mcp remove|enable|disable|trust|untrust|test <id>',
    '  topos mcp import <文件|-> [--replace]',
    '                                导入常见 mcpServers JSON；- 表示标准输入',
  ],
  run(context) {
    const command = parseMcpArgs(context.argv);
    if (command.kind === 'usage-error') {
      context.io.err(command.message);
      return 2;
    }

    return mcpCommand(command, { ...context, ...context.services });
  },
};
