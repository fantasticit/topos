import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { HostBridge } from '@/host-bridge.js';
import type { CapabilityRow } from '@/live-state.js';
import { useMcp } from '@/use-mcp.js';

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

describe('MCP 设置入口', () => {
  it('只在 MCP 能力块启用且宿主已连接时提供管理端口', () => {
    expect(renderHook(() => useMcp(bridge, capability(false))).result.current).toBeUndefined();
    expect(renderHook(() => useMcp(bridge, capability(true))).result.current).toBeDefined();
    expect(renderHook(() => useMcp(undefined, capability(true))).result.current).toBeUndefined();
  });
});
