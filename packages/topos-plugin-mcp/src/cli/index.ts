import type { PluginCliCommand } from '@topos/core';
import { parseMcpArgs } from './mcp-args.js';
import { mcpCommand } from './command.js';
export { mcpCommand } from './command.js';
export type { McpArgs } from './mcp-args.js';

export const MCP_CLI_COMMAND: PluginCliCommand = {
  name: 'mcp',
  summary: '管理 MCP 服务器',
  help: [
    { kind: 'command', args: 'list', description: '列出用户级 MCP 服务器；凭据仅显示来源。' },
    {
      kind: 'command',
      args: 'add|update <id>',
      description: '新增或更新服务器；连接配置变更后保持停用。',
    },
    {
      kind: 'option',
      syntax: '--command <程序> [--arg <值>] [--cwd <绝对路径>]',
      description: '配置 stdio 服务器。',
    },
    {
      kind: 'option',
      syntax: '--url <URL> [--allow-insecure-http]',
      description: '配置 HTTP 服务器。',
    },
    { kind: 'option', syntax: '--env NAME=ENV_NAME', description: '引用 stdio 环境变量，可重复。' },
    {
      kind: 'option',
      syntax: '--header NAME=ENV_NAME',
      description: '引用 HTTP 请求头环境变量，可重复。',
    },
    { kind: 'option', syntax: '--bearer-env ENV_NAME', description: '引用 Bearer 凭据环境变量。' },
    { kind: 'option', syntax: '--secret bearer|env:NAME|header:NAME', description: '设置凭据值。' },
    { kind: 'note', text: '凭据值不进入命令参数：终端内遮罩读取，非交互时逐行读取标准输入。' },
    {
      kind: 'command',
      args: 'remove|enable|disable|trust|untrust|test <id>',
      description: '移除、启停、授信或测试指定服务器。',
    },
    {
      kind: 'command',
      args: 'import <文件|-> [--replace]',
      description: '导入 mcpServers JSON；- 表示标准输入。',
    },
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
