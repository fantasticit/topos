import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { UiControlProxy as HostBridge } from '@topos/ui-extension';
type CapabilityRow = { readonly id: string; readonly enabled: boolean };
import { useMcp } from '@/ui/use-mcp.js';

const bridge = { call: vi.fn() } as unknown as HostBridge;

function capability(enabled: boolean): readonly CapabilityRow[] {
  return [
    {
      id: 'mcp',
      enabled,
    },
  ];
}

describe('MCP 管理端口', () => {
  it('只在 MCP 能力块启用且宿主已连接时提供管理端口', () => {
    expect(renderHook(() => useMcp(bridge, capability(false))).result.current).toBeUndefined();
    expect(renderHook(() => useMcp(bridge, capability(true))).result.current).toBeDefined();
    expect(renderHook(() => useMcp(undefined, capability(true))).result.current).toBeUndefined();
  });

  it('把全部管理操作映射到对应的 Host RPC', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === '@topos/plugin-mcp.test') {
        return { ok: true, servers: [], tools: [], diagnostics: [] };
      }
      if (method === '@topos/plugin-mcp.activate') {
        return {
          test: { ok: true, servers: [], tools: [], diagnostics: [] },
          config: { version: 1, servers: [] },
        };
      }
      if (method === '@topos/plugin-mcp.import') {
        return { config: { version: 1, servers: [] }, errors: [] };
      }
      return { version: 1, servers: [] };
    });
    const connected = { call } as unknown as HostBridge;
    const current = renderHook(() => useMcp(connected, capability(true))).result.current!;
    const document = { mcpServers: {} };

    await current.load();
    await current.upsert({ id: 'local' });
    await current.remove('local');
    await current.setEnabled('local', true);
    await current.test('local');
    await current.activate('local');
    await current.import(document, false);

    expect(call.mock.calls).toEqual([
      ['@topos/plugin-mcp.list'],
      ['@topos/plugin-mcp.upsert', { server: { id: 'local' } }],
      ['@topos/plugin-mcp.remove', { id: 'local' }],
      ['@topos/plugin-mcp.set-enabled', { id: 'local', enabled: true }],
      ['@topos/plugin-mcp.test', { id: 'local' }],
      ['@topos/plugin-mcp.activate', { id: 'local' }],
      ['@topos/plugin-mcp.import', { document, replace: false }],
    ]);
  });
});
