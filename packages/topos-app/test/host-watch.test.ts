import { describe, expect, it } from 'vitest';

import type { HostBridge } from '@/host-bridge.js';
import { discoverHostEndpoint } from '@/host-endpoint.js';
import { onSidecarExit, watchHostBridge } from '@/host-watch.js';

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
} {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function stubBridge(closed: Promise<void>, onClose: () => void): HostBridge {
  return {
    async call() {
      return [];
    },
    attach() {
      return undefined;
    },
    subscribe() {
      return () => undefined;
    },
    close: onClose,
    closed,
  };
}

describe('宿主发现', () => {
  it('优先用发现接口，失败则回退 window 注入', async () => {
    const fetched = await discoverHostEndpoint(
      { __TOPOS_PORT: 1, __TOPOS_TOKEN: 'old' },
      async () =>
        new Response(JSON.stringify({ port: 9, token: 'fresh' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    expect(fetched).toEqual({ port: 9, token: 'fresh' });
    const fallback = await discoverHostEndpoint(
      { __TOPOS_PORT: 2, __TOPOS_TOKEN: 'win' },
      async () => {
        throw new Error('offline');
      },
    );
    expect(fallback).toEqual({ port: 2, token: 'win' });
  });
});

describe('宿主通道监督', () => {
  it('打开失败会重试，成功后通道断开再拉起', async () => {
    const pauses: number[] = [];
    const connects: string[] = [];
    const events: string[] = [];
    const ac = new AbortController();
    let round = 0;
    const running = watchHostBridge({
      signal: ac.signal,
      resolveEndpoint: async () => ({ port: 7, token: 'k' }),
      connect: async () => {
        round += 1;
        connects.push(`try-${round}`);
        if (round === 1) {
          throw new Error('宿主通道打开失败。');
        }
        if (round === 2) {
          const done = deferred();
          queueMicrotask(() => {
            done.resolve();
          });
          return stubBridge(done.promise, () => {
            done.resolve();
          });
        }
        ac.abort();
        return stubBridge(Promise.resolve(), () => undefined);
      },
      onBridge: (bridge) => {
        events.push(bridge === undefined ? 'down' : 'up');
      },
      onError: (message) => {
        events.push(message);
      },
      pause: async (ms) => {
        pauses.push(ms);
      },
    });
    await running;
    expect(connects).toEqual(['try-1', 'try-2', 'try-3']);
    expect(events[0]).toBe('宿主通道打开失败。');
    expect(events).toContain('up');
    expect(events).toContain('down');
    expect(pauses.length).toBeGreaterThan(0);
  });

  it('sidecar 非主动停止时退出要拉起', () => {
    let spawned = 0;
    onSidecarExit(
      () => false,
      () => {
        spawned += 1;
      },
    )();
    onSidecarExit(
      () => true,
      () => {
        spawned += 1;
      },
    )();
    expect(spawned).toBe(1);
  });
});
