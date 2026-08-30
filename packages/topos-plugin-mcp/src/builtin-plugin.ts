import type { KernelPluginDefinition, KernelPluginRegistry } from '@topos/core';
import { MCP_CLI_COMMAND } from './cli/index.js';
import { MCP_METHODS, runMcpControl } from './control.js';
import { MCP_APPROVAL_SERVICE, mcpRuntimeContribution } from './runtime-contribution.js';
import { createMcpWorkspaceApprovalPool } from './approval-pool.js';

export const MCP_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: '@topos/plugin-mcp',
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: [],
      events: [],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [],
      commands: [],
      capabilities: ['mcp'],
      cli: ['mcp'],
      control: [...MCP_METHODS],
      runtime: ['mcp.runtime'],
      services: [MCP_APPROVAL_SERVICE],
    },
  },
  activate(registry) {
    registry.addCapability({
      id: 'mcp',
      label: 'MCP',
      description: '连接外部服务器提供的工具。',
      envKey: 'TOPOS_MCP',
      requires: [],
    });
    registry.addCliCommand(MCP_CLI_COMMAND);
    registry.addScopedService({
      key: MCP_APPROVAL_SERVICE,
      scope: 'process',
      create(context) {
        if (context.level !== 'process') {
          throw new Error('MCP 审批池需要进程作用域。');
        }
        return createMcpWorkspaceApprovalPool(context.docs);
      },
    });
    registry.addRuntimeContext({ id: 'mcp.runtime', contribute: mcpRuntimeContribution });
    for (const name of MCP_METHODS) {
      registry.addControlMethod({
        name,
        run: (context, params) => runMcpControl(context, name, params),
      });
    }
  },
};
