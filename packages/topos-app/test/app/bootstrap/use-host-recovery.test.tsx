import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { LiveAction } from '@/app/composition/live-state.js';
import { bootstrapConnectedBridge } from '@/app/bootstrap/bootstrap-recovery.js';

const state = vi.hoisted(() => ({ attempts: 0 }));

vi.mock('@/app/bootstrap/bootstrap-recovery.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/app/bootstrap/bootstrap-recovery.js')>();
  return { ...original, bootstrapConnectedBridge: vi.fn(original.bootstrapConnectedBridge) };
});

vi.mock('@/platform/host/host-endpoint.js', () => ({
  discoverHostEndpoint: vi.fn(async () => ({ port: 9, mintTicket: async () => 'ticket' })),
}));

vi.mock('@/platform/host/host-bridge.js', () => ({
  openHostBridge: vi.fn(async () => {
    state.attempts += 1;
    const round = state.attempts;
    let drop = (): void => undefined;
    const closed = new Promise<void>((resolve) => {
      drop = resolve;
    });
    if (round === 1) {
      queueMicrotask(drop);
    }
    return {
      call: async (method: string) => {
        if (round === 1) {
          return new Promise<unknown>(() => undefined);
        }
        return method === 'model.list' ? {} : [];
      },
      attach: () => undefined,
      subscribe: () => () => undefined,
      close: drop,
      closed,
    };
  }),
}));

describe('首轮加载的实际接线', () => {
  it('通道在首轮请求期间断开后由 useHostRuntime 建立第二条连接', async () => {
    state.attempts = 0;
    vi.mocked(bootstrapConnectedBridge).mockClear();
    const actions: LiveAction[] = [];
    const dispatch = (action: LiveAction): void => {
      actions.push(action);
    };
    const { useHostRuntime } = await import('@/app/bootstrap/use-host.js');
    const { unmount } = renderHook(() => useHostRuntime(undefined, dispatch));
    try {
      await waitFor(() => {
        expect(state.attempts).toBe(2);
        expect(actions).toContainEqual({ type: 'hydrate', bootstrapped: true });
        expect(bootstrapConnectedBridge).toHaveBeenCalledTimes(2);
      });
    } finally {
      unmount();
    }
  });
});
