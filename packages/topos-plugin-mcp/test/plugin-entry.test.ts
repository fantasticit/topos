import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { MCP_CONTROL_METHODS } from '@/control.js';
import plugin, { MCP_CONNECTOR_SLOT } from '@/plugin.js';
import { MCP_READINESS_METHOD } from '@/readiness.js';
import { MCP_RUN_CONTRIBUTION } from '@/run.js';

describe('MCP 插件入口', () => {
  it('注册连接器提供方插槽与自有 CLI 命令', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);

    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['provided-slot', MCP_CONNECTOR_SLOT],
      ['cli-command', 'mcp'],
      ['run', MCP_RUN_CONTRIBUTION],
      ...MCP_CONTROL_METHODS.map((method) => ['control', method]),
      ['control', MCP_READINESS_METHOD],
      ['surface', 'mcp'],
      ['surface', 'setup-request'],
    ]);
  });
});
