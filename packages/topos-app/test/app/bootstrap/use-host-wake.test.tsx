/**
 * **Wire**：壳派来的就绪通报真的唤醒了监督循环，而不只是 `watchHostBridge` 多了个参数。
 *
 * 退避的计时器被冻住（假时钟，一毫秒都不往前走）：只有就绪通报能让界面去连。
 */
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ injected: false, opened: 0 }));

vi.mock('@/platform/host/host-endpoint.js', () => ({
  discoverHostEndpoint: vi.fn(async () =>
    state.injected ? { port: 9, mintTicket: async () => 'ticket' } : undefined,
  ),
}));

vi.mock('@/platform/host/host-bridge.js', () => ({
  openHostBridge: vi.fn(async () => {
    state.opened += 1;
    return {
      call: async () => new Promise<unknown>(() => undefined),
      attach: () => undefined,
      subscribe: () => () => undefined,
      close: () => undefined,
      closed: new Promise<void>(() => undefined),
    };
  }),
}));

afterEach(() => {
  vi.useRealTimers();
});

describe('就绪通报唤醒连接', () => {
  it('壳注入端口并派来就绪后，界面不等退避睡完就去连', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    state.injected = false;
    state.opened = 0;
    const { useHostRuntime } = await import('@/app/bootstrap/use-host.js');
    const { unmount } = renderHook(() => useHostRuntime(undefined, () => undefined));
    try {
      // 挂载时端口还没注入：循环扑空，进了第一段退避。
      await vi.advanceTimersByTimeAsync(0);
      expect(state.opened).toBe(0);

      state.injected = true;
      window.dispatchEvent(
        new CustomEvent('topos:sidecar', { detail: { state: 'ready', detail: '' } }),
      );
      await vi.advanceTimersByTimeAsync(0);

      expect(state.opened).toBe(1);
    } finally {
      unmount();
    }
  });
});
