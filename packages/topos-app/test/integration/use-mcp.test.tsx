import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createMcpPort } from '@/features/mcp/data/mcp-port.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const bridge = { call: vi.fn() } as unknown as HostBridge;

function capability(enabled: boolean): readonly CapabilityRow[] {
  return [
    {
      id: 'mcp',
      packageName: '@topos/plugin-mcp',
      enabled,
      selfEnabled: enabled,
    },
  ];
}

describe('MCP 管理端口', () => {
  it('只在 MCP 能力块启用且宿主已连接时提供管理端口', () => {
    expect(
      renderHook(() => createMcpPort(bridge, capability(false))).result.current,
    ).toBeUndefined();
    expect(renderHook(() => createMcpPort(bridge, capability(true))).result.current).toBeDefined();
    expect(
      renderHook(() => createMcpPort(undefined, capability(true))).result.current,
    ).toBeUndefined();
  });

  it('把全部管理操作映射到插件声明发现与通用控制调用', async () => {
    const controls = [
      'mcp.list',
      'mcp.upsert',
      'mcp.remove',
      'mcp.set-enabled',
      'mcp.test',
      'mcp.activate',
      'mcp.import',
    ];
    const call = vi.fn(async (method: string, raw?: unknown) => {
      if (method === 'plugin.list') {
        return [{ id: '@topos/plugin-mcp', controls }];
      }
      const request = raw as { method: string };
      if (request.method === 'mcp.test') {
        return { ok: true, servers: [], tools: [], diagnostics: [] };
      }
      if (request.method === 'mcp.activate') {
        return {
          test: { ok: true, servers: [], tools: [], diagnostics: [] },
          config: { version: 1, servers: [] },
        };
      }
      if (request.method === 'mcp.import') {
        return { config: { version: 1, servers: [] }, errors: [] };
      }
      return { version: 1, servers: [] };
    });
    const connected = { call } as unknown as HostBridge;
    const current = renderHook(() => createMcpPort(connected, capability(true))).result.current!;
    const document = { mcpServers: {} };

    await current.load();
    await current.upsert({ id: 'local' });
    await current.remove('local');
    await current.setEnabled('local', true);
    await current.test('local');
    await current.activate('local');
    await current.import(document, false);

    expect(call.mock.calls).toEqual([
      ['plugin.list'],
      ['plugin.call', { pluginId: '@topos/plugin-mcp', method: 'mcp.list' }],
      [
        'plugin.call',
        {
          pluginId: '@topos/plugin-mcp',
          method: 'mcp.upsert',
          params: { server: { id: 'local' } },
        },
      ],
      [
        'plugin.call',
        { pluginId: '@topos/plugin-mcp', method: 'mcp.remove', params: { id: 'local' } },
      ],
      [
        'plugin.call',
        {
          pluginId: '@topos/plugin-mcp',
          method: 'mcp.set-enabled',
          params: { id: 'local', enabled: true },
        },
      ],
      [
        'plugin.call',
        { pluginId: '@topos/plugin-mcp', method: 'mcp.test', params: { id: 'local' } },
      ],
      [
        'plugin.call',
        { pluginId: '@topos/plugin-mcp', method: 'mcp.activate', params: { id: 'local' } },
      ],
      [
        'plugin.call',
        {
          pluginId: '@topos/plugin-mcp',
          method: 'mcp.import',
          params: { document, replace: false },
        },
      ],
    ]);
  });
});
