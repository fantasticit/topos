import { expect, it, vi } from 'vitest';

import { watchHostBridge } from '@/platform/host/host-watch.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { HostEndpoint } from '@/platform/host/host-endpoint.js';

it('U21 每一轮没连上（无端点 / 连接抛错）各记一次落空；连上那一轮不记', async () => {
  const ac = new AbortController();
  const onAttemptFailed = vi.fn();
  const endpoint = { port: 1 } as unknown as HostEndpoint;
  const endpoints = [undefined, endpoint, endpoint];
  let connects = 0;
  let drop = (): void => undefined;
  const bridge = {
    closed: new Promise<void>((resolve) => {
      drop = resolve;
    }),
    close: vi.fn(),
  } as unknown as HostBridge;
  await watchHostBridge({
    signal: ac.signal,
    resolveEndpoint: async () => endpoints.shift(),
    connect: async () => {
      connects += 1;
      if (connects === 1) {
        throw new Error('拒绝连接');
      }
      return bridge;
    },
    onBridge: (next) => {
      // 连上后让连接断开，并在断开回调里停掉循环。
      if (next !== undefined) {
        drop();
      } else {
        ac.abort();
      }
    },
    onError: vi.fn(),
    pause: async () => undefined,
    onAttemptFailed,
  });
  expect(connects).toBe(2);
  expect(onAttemptFailed).toHaveBeenCalledTimes(2);
});
