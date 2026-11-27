import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('网易邮箱连接器插件入口', () => {
  it('向 MCP 连接器插槽注册提供方', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['surface', 'mail-draft'],
      ['control', 'mail-draft.list'],
      ['control', 'mail-draft.read'],
      ['control', 'mail-draft.save'],
      ['control', 'mail-draft.availability'],
      ['consumed-slot', '@topos/plugin-mcp.connectors'],
    ]);
  });
});
