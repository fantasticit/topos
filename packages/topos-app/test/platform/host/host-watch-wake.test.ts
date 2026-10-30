/**
 * **壳说「后台服务已就绪」时，界面要立刻去连，不许再按退避表白等。**
 *
 * 退避表是 250 / 500 / 1000 / 2000 / 4000 ms。后台服务在第 4 s 就绪时，页面下一次
 * 尝试落在第 7.75 s——白等约 3.7 s；Windows 冷启动之后每次最多再白等 4 s
 * （诊断见 `openspec/changes/topos-portable-startup/tasks.md`「启动关键路径：第二轮」）。
 * 壳在连上之后先注端口、再派 `topos:sidecar {state:'ready'}`（`lib.rs` 的
 * `connect_and_report`），那就是唤醒信号。
 */
import { describe, expect, it, vi } from 'vitest';

import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { HostEndpoint } from '@/platform/host/host-endpoint.js';
import { watchHostBridge } from '@/platform/host/host-watch.js';

const ENDPOINT: HostEndpoint = { port: 7, mintTicket: async () => 't' };

function stubBridge(): HostBridge {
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
    close() {
      return undefined;
    },
    closed: new Promise<void>(() => undefined),
  };
}

/** 一个唤醒源：测试手里握着「派一次就绪」的开关。 */
function wakeSource(): { wake: (listener: () => void) => () => void; fire: () => void } {
  const listeners = new Set<() => void>();
  return {
    wake: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    fire: () => {
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

describe('就绪唤醒打断退避', () => {
  it('退避中收到就绪立刻重试，不等退避睡完', async () => {
    const controller = new AbortController();
    const source = wakeSource();
    let ready = false;
    let looked = 0;
    const connected: HostEndpoint[] = [];

    const done = watchHostBridge({
      signal: controller.signal,
      resolveEndpoint: async () => {
        looked += 1;
        return ready ? ENDPOINT : undefined;
      },
      connect: async (endpoint) => {
        connected.push(endpoint);
        controller.abort();
        return stubBridge();
      },
      onBridge: () => undefined,
      onError: () => undefined,
      // 退避永远睡不完：只有唤醒能让循环往下走。
      pause: () => new Promise<void>(() => undefined),
      wake: source.wake,
    });
    // 先确认循环已经读过一次端点、扑空、进了那段睡不完的退避。
    await vi.waitFor(() => {
      expect(looked).toBe(1);
    });
    ready = true;
    source.fire();

    await vi.waitFor(() => {
      expect(connected).toEqual([ENDPOINT]);
    });
    await done;
  });

  it('就绪先于退避到达也不丢：下一次退避直接跳过', async () => {
    const controller = new AbortController();
    const source = wakeSource();
    let looked = 0;
    const connected: number[] = [];

    const done = watchHostBridge({
      signal: controller.signal,
      resolveEndpoint: async () => {
        looked += 1;
        if (looked === 1) {
          // 正在读端点的那一刻壳派来了就绪——此时循环还没进入退避。
          source.fire();
          return undefined;
        }
        return ENDPOINT;
      },
      connect: async () => {
        connected.push(looked);
        controller.abort();
        return stubBridge();
      },
      onBridge: () => undefined,
      onError: () => undefined,
      pause: () => new Promise<void>(() => undefined),
      wake: source.wake,
    });

    await vi.waitFor(() => {
      expect(connected).toEqual([2]);
    });
    await done;
  });

  it('循环结束后退订唤醒源，不留悬挂的监听', async () => {
    const controller = new AbortController();
    let subscribed = 0;
    let unsubscribed = 0;

    controller.abort();
    await watchHostBridge({
      signal: controller.signal,
      resolveEndpoint: async () => undefined,
      connect: async () => stubBridge(),
      onBridge: () => undefined,
      onError: () => undefined,
      wake: () => {
        subscribed += 1;
        return () => {
          unsubscribed += 1;
        };
      },
    });

    expect(unsubscribed).toBe(subscribed);
  });
});
