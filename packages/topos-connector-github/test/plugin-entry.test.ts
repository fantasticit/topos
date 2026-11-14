import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('GitHub 连接器插件入口', () => {
  it('向 MCP 连接器插槽注册提供方', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['consumed-slot', '@topos/plugin-mcp.connectors'],
      ['control', 'github.repository'],
      ['control', 'github.items'],
      ['control', 'github.agents'],
      ['control', 'github.repair'],
      ['surface', 'repository-items'],
    ]);
  });
});
