import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { MCP_BUILTIN_PLUGIN } from '@/builtin-plugin';

describe('MCP 插件纵向入口', () => {
  it('唯一owner贡献CLI，卸载后命令与能力同时消失', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, MCP_BUILTIN_PLUGIN, { provenance: 'builtin' });
    expect(registrar.cliCommands.map((item) => [item.pluginId, item.command.name])).toEqual([
      ['@topos/plugin-mcp', 'mcp'],
    ]);
    expect(registrar.capabilities.map((item) => item.contribution.id)).toEqual(['mcp']);
    expect(registrar.runtimeContexts.map((item) => item.contribution.id)).toEqual(['mcp.runtime']);
    expect(registrar.scopedServices.map((item) => item.contribution.key)).toEqual([
      '@topos/plugin-mcp.approvals',
    ]);
    registrar.dispose();
    expect(registrar.cliCommands).toEqual([]);
    expect(registrar.capabilities).toEqual([]);
  });
});
