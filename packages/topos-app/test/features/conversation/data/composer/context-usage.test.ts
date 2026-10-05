import { loadContextUsage } from '@/features/conversation/data/composer/context-usage.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { describe, expect, it, vi } from 'vitest';

function unavailableBridge(): HostBridge & { call: ReturnType<typeof vi.fn> } {
  const call = vi.fn(async (method: string): Promise<unknown> => {
    if (method === 'plugin.list') {
      return [];
    }
    throw new Error(`不应调用 ${method}`);
  });
  return {
    call,
    attach: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    close: vi.fn(),
    closed: Promise.resolve(),
  };
}

describe('上下文用量插件控制调用', () => {
  it('插件不可用时直接失败，不回退专用 RPC', async () => {
    const bridge = unavailableBridge();

    await expect(loadContextUsage(bridge, 'main', 'sa')).rejects.toThrow('不可用');
    expect(bridge.call.mock.calls).toEqual([['plugin.list']]);
  });
});
