/**
 * **端点晚到不等于没有端点。**
 *
 * 打包后的 `.app` 里，WebView 从磁盘瞬间加载完；而 Rust 要等 sidecar 打印出
 * hello 那一行（Node 启动三四百毫秒）才 `window.eval` 把端口与凭证注进来。
 * 界面挂载的那一刻 `window.__TOPOS_PORT` 必然还是空的。
 *
 * 此前两处都当场放弃：
 *
 *  - `use-host.ts` 挂载时读不到就 `return`，**连 watch 都不启动**；
 *  - `watchHostBridge` 拿到 `undefined` 就 `return`，退避重连对"还没出现"这种
 *    情形完全不生效——它只管"连上过又断了"。
 *
 * 于是打包后的应用永远停在「未连接」，而 sidecar 进程其实一直好好跑着
 * （实测：`ps` 里那个 `topos-host` 子进程在，端口也听着）。开发期碰不到，
 * 因为 Vite 把这两个全局量**同步写进了 HTML**（`vite-plugin-host.ts`）。
 */
import { describe, expect, it, vi } from 'vitest';

import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { HostEndpoint } from '@/platform/host/host-endpoint.js';
import { watchHostBridge } from '@/platform/host/host-watch.js';

function stubBridge(closed: Promise<void>): HostBridge {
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
    closed,
  };
}

describe('端点晚到', () => {
  it('先读不到就等着，等到了照样连上', async () => {
    const controller = new AbortController();
    let looked = 0;
    const bridges: (HostBridge | undefined)[] = [];

    const done = watchHostBridge({
      signal: controller.signal,
      resolveEndpoint: async () => {
        looked += 1;
        // 前三次注入还没到——这正是打包后必然发生的时序。
        return looked <= 3
          ? undefined
          : ({ port: 7, mintTicket: async () => 't' } satisfies HostEndpoint);
      },
      // `closed` 立刻兑现：连上之后让 `settle` 正常返回，循环才走得到下一轮。
      connect: async () => stubBridge(Promise.resolve()),
      onBridge: (bridge) => {
        bridges.push(bridge);
        if (bridge !== undefined) {
          controller.abort();
        }
      },
      onError: () => undefined,
      // 不睡真的墙钟：退避的**存在**是判据，具体睡多久不是。
      pause: async () => undefined,
    });
    await done;

    expect(looked).toBeGreaterThan(3);
    expect(bridges.filter(Boolean)).toHaveLength(1);
  });

  it('等的时候要退避，不能空转把 CPU 烧了', async () => {
    const controller = new AbortController();
    const slept: number[] = [];
    let looked = 0;

    await watchHostBridge({
      signal: controller.signal,
      resolveEndpoint: async () => {
        looked += 1;
        if (looked >= 4) {
          controller.abort();
        }
        return undefined;
      },
      connect: async () => stubBridge(Promise.resolve()),
      onBridge: () => undefined,
      onError: () => undefined,
      pause: async (ms) => {
        slept.push(ms);
      },
    });

    expect(slept.length).toBeGreaterThan(0);
    // 退避是递增的：一直 250ms 地问，等一个永远不来的端点就是在空转。
    expect(slept[slept.length - 1]).toBeGreaterThan(slept[0] as number);
  });

  it('中止之后不再看——组件卸载了就该停', async () => {
    const controller = new AbortController();
    let looked = 0;

    controller.abort();
    await watchHostBridge({
      signal: controller.signal,
      resolveEndpoint: async () => {
        looked += 1;
        return undefined;
      },
      connect: async () => stubBridge(Promise.resolve()),
      onBridge: () => undefined,
      onError: () => undefined,
      pause: async () => undefined,
    });

    expect(looked).toBe(0);
  });
});

/**
 * 判据落在 `use-host` **有没有真的去连**上。
 *
 * 此前它在挂载那一刻读不到全局量就 `return`，`watchHostBridge` 一次都不会跑；
 * 于是端点后到时，没有任何人再看一眼。这正是打包后必然发生的顺序。
 */
vi.mock('@/platform/host/host-bridge.js', () => ({
  openHostBridge: vi.fn(async (endpoint: HostEndpoint) => {
    connected.push(endpoint);
    return {
      async call() {
        return [];
      },
      attach: () => undefined,
      subscribe: () => () => undefined,
      close: () => undefined,
      closed: new Promise<void>(() => undefined),
    };
  }),
}));

const connected: HostEndpoint[] = [];

describe('挂载时读不到端点', () => {
  it('端点后到，界面照样连得上——不许在挂载那一刻就收工', async () => {
    const { useHostRuntime } = await import('@/app/bootstrap/use-host.js');
    const { renderHook, waitFor } = await import('@testing-library/react');

    // 挂载时两个全局量都是空的，正是打包后那一瞬间的样子。
    delete window.__TOPOS_PORT;
    // `liveDispatch` 必须是稳定引用：每次渲染换一个新函数会让 effect 自激重连，
    // 那是用例自己造出来的假象，不是被测行为。真实调用方给的是 reducer 的 dispatch。
    const dispatch = (): void => undefined;
    renderHook(() => useHostRuntime(undefined, dispatch));

    // sidecar 起来了，Rust 这时才把**端口**注进来。凭证不在其中——页面上没有它。
    window.__TOPOS_PORT = 7;

    await waitFor(() => {
      expect(connected).toHaveLength(1);
    });
    expect(connected[0]?.port).toBe(7);
  });
});
