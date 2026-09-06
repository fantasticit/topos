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

  it('把全部管理操作映射到对应的 Host RPC', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'mcp.test') {
        return { ok: true, servers: [], tools: [], diagnostics: [] };
      }
      if (method === 'mcp.activate') {
        return {
          test: { ok: true, servers: [], tools: [], diagnostics: [] },
          config: { version: 1, servers: [] },
        };
      }
      if (method === 'mcp.import') {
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
      ['mcp.list'],
      ['mcp.upsert', { server: { id: 'local' } }],
      ['mcp.remove', { id: 'local' }],
      ['mcp.set-enabled', { id: 'local', enabled: true }],
      ['mcp.test', { id: 'local' }],
      ['mcp.activate', { id: 'local' }],
      ['mcp.import', { document, replace: false }],
    ]);
  });
});
