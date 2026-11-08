/**
 * **页面上再也读不到长期凭证。**
 *
 * 这一组用例把旧形态当成变异：只要有人把长期令牌重新注回页面、或者让它重新
 * 出现在连接 URL 上，这里就红。
 */
import { describe, expect, it, vi } from 'vitest';

import { openHostBridge, type SocketLike } from '@/platform/host/host-bridge.js';
import {
  HOST_PORT_COMMAND,
  MINT_TICKET_COMMAND,
  agentUrl,
  controlUrl,
  discoverHostEndpoint,
  readHostEndpoint,
} from '@/platform/host/host-endpoint.js';
import { watchHostBridge } from '@/platform/host/host-watch.js';

const LONG_LIVED = 'long-lived-control-plane-token';

/** 一个记下自己被造成什么样的假 socket。**不自己 open**，由用例掐时机。 */
function fakeSockets(urls: string[]): {
  ctor: new (url: string) => SocketLike;
  open: () => void;
} {
  const listeners: { type: string; fn: (event: { data?: unknown }) => void }[] = [];
  class Fake implements SocketLike {
    constructor(url: string) {
      urls.push(url);
    }
    addEventListener(type: string, fn: (event: { data?: unknown }) => void): void {
      listeners.push({ type, fn });
    }
    send(): void {}
    close(): void {}
  }
  return {
    ctor: Fake as unknown as new (url: string) => SocketLike,
    open: () => {
      for (const one of listeners.filter((item) => item.type === 'open')) {
        one.fn({});
      }
    },
  };
}

describe('页面拿的是一次性票据，不是长期令牌', () => {
  it('壳注了长期令牌也没用——端点上根本没有装它的地方', () => {
    const endpoint = readHostEndpoint({
      __TOPOS_PORT: 9,
      // 旧形态：这个字段今天已经不在 `HostGlobals` 上。
      __TOPOS_TOKEN: LONG_LIVED,
    } as unknown as Parameters<typeof readHostEndpoint>[0]);
    expect(endpoint).toBeDefined();
    expect(JSON.stringify(endpoint)).not.toContain(LONG_LIVED);
  });

  it('连接 URL 上带的是刚换来的票据', async () => {
    const urls: string[] = [];
    const sockets = fakeSockets(urls);
    const invoke = vi.fn(async () => 'ticket-a');
    const endpoint = readHostEndpoint({ __TOPOS_PORT: 9, __TAURI__: { core: { invoke } } });
    const pending = openHostBridge(endpoint!, sockets.ctor);
    await vi.waitFor(() => {
      expect(urls).toHaveLength(2);
    });
    sockets.open();
    await pending;
    expect(urls).toEqual([
      'ws://127.0.0.1:9/control?token=ticket-a',
      'ws://127.0.0.1:9/agent?token=ticket-a',
    ]);
    expect(invoke).toHaveBeenCalledWith(MINT_TICKET_COMMAND);
  });

  it('**两条通道各要一张票**：一张票开不了第二条，所以必须换两次', async () => {
    const urls: string[] = [];
    const sockets = fakeSockets(urls);
    let issued = 0;
    const invoke = vi.fn(async () => {
      issued += 1;
      return `ticket-${issued}`;
    });
    const endpoint = readHostEndpoint({ __TOPOS_PORT: 9, __TAURI__: { core: { invoke } } });
    const pending = openHostBridge(endpoint!, sockets.ctor);
    await vi.waitFor(() => {
      expect(urls).toHaveLength(2);
    });
    sockets.open();
    await pending;
    expect(invoke).toHaveBeenCalledTimes(2);
    // 两条 URL 上的票**不一样**——用同一张的话服务端会拒掉第二条。
    expect(urls[0]).not.toBe(urls[1]?.replace('/agent', '/control'));
  });

  it('**重连要的是新票**：票不许被缓存进端点，否则第一次断线之后就再也连不上', async () => {
    const urls: string[] = [];
    const sockets = fakeSockets(urls);
    let issued = 0;
    const invoke = vi.fn(async () => {
      issued += 1;
      return `ticket-${issued}`;
    });
    const endpoint = readHostEndpoint({ __TOPOS_PORT: 9, __TAURI__: { core: { invoke } } });
    const first = openHostBridge(endpoint!, sockets.ctor);
    await vi.waitFor(() => {
      expect(urls).toHaveLength(2);
    });
    sockets.open();
    await first;
    const second = openHostBridge(endpoint!, sockets.ctor);
    await vi.waitFor(() => {
      expect(urls).toHaveLength(4);
    });
    sockets.open();
    await second;
    expect(new Set(urls)).toHaveLength(4);
    expect(urls[2]).toContain('ticket-3');
  });

  it('开发服那条路：票走 `/__topos-ticket`，端口走 `/__topos-host`，令牌哪条都不走', async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      if (url === '/__topos-host') {
        return new Response(JSON.stringify({ port: 7 }), { status: 200 });
      }
      return new Response(JSON.stringify({ ticket: 'dev-ticket' }), { status: 200 });
    }) as unknown as typeof fetch;
    const endpoint = await discoverHostEndpoint({}, fetchImpl);
    expect(endpoint?.port).toBe(7);
    expect(await endpoint?.mintTicket()).toBe('dev-ticket');
    expect(seen).toEqual(['/__topos-host', '/__topos-ticket']);
  });

  it('开发页重载丢掉注入端口后，从桌面壳重新读取当前端口', async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === HOST_PORT_COMMAND) {
        return 19;
      }
      if (command === MINT_TICKET_COMMAND) {
        return 'reloaded-ticket';
      }
      throw new Error(`未知命令：${command}`);
    });
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({}), { status: 200 }),
    ) as unknown as typeof fetch;

    const globals = Object.defineProperty({}, '__TAURI_INTERNALS__', { value: { invoke } });
    const endpoint = await discoverHostEndpoint(globals, fetchImpl);

    expect(endpoint?.port).toBe(19);
    expect(await endpoint?.mintTicket()).toBe('reloaded-ticket');
    expect(invoke.mock.calls).toEqual([[HOST_PORT_COMMAND], [MINT_TICKET_COMMAND]]);
  });

  it('后台重启后优先使用壳当前端口而非旧注入端口', async () => {
    const invoke = vi.fn(async () => 19);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ port: 7 })));

    const endpoint = await discoverHostEndpoint(
      { __TOPOS_PORT: 9, __TAURI_INTERNALS__: { invoke } },
      fetchImpl,
    );

    expect(endpoint?.port).toBe(19);
    expect(invoke).toHaveBeenCalledWith(HOST_PORT_COMMAND);
  });

  it('后台恢复期间继续等待，不把旧注入端口拿来建连接', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('后台服务正在恢复');
    });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ port: 7 })));

    const endpoint = await discoverHostEndpoint(
      { __TOPOS_PORT: 9, __TAURI_INTERNALS__: { invoke } },
      fetchImpl,
    );

    expect(endpoint).toBeUndefined();
    expect(invoke).toHaveBeenCalledWith(HOST_PORT_COMMAND);
  });

  it('发现接口就算把令牌吐回来，也没有任何地方接得住它', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ port: 7, token: LONG_LIVED }), { status: 200 }),
    ) as unknown as typeof fetch;
    const endpoint = await discoverHostEndpoint({}, fetchImpl);
    expect(JSON.stringify(endpoint)).not.toContain(LONG_LIVED);
  });

  it('换不出票就**抛**，不是拿一个空串去连——否则现场看起来像"凭证是错的"', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('', { status: 503 }),
    ) as unknown as typeof fetch;
    const endpoint = readHostEndpoint({ __TOPOS_PORT: 9 }, fetchImpl);
    await expect(endpoint?.mintTicket()).rejects.toThrow();
  });

  it('换票失败不会把重连循环打死：这一轮报错，下一轮照样再试', async () => {
    const controller = new AbortController();
    const errors: string[] = [];
    let tries = 0;
    const endpoint = {
      port: 9,
      mintTicket: async () => {
        tries += 1;
        throw new Error('sidecar 还没起来');
      },
    };
    const done = watchHostBridge({
      signal: controller.signal,
      resolveEndpoint: async () => endpoint,
      connect: async (one) => {
        await one.mintTicket();
        throw new Error('不该走到这里');
      },
      onBridge: () => {},
      onError: (message) => {
        errors.push(message);
        if (errors.length >= 3) {
          controller.abort();
        }
      },
      pause: async () => {},
    });
    await done;
    expect(tries).toBeGreaterThanOrEqual(3);
    expect(errors).toHaveLength(3);
  });
});

describe('URL 拼装', () => {
  it('票据落在 token 参数上，两条通道各自的路径分得开', () => {
    const endpoint = { port: 5, mintTicket: async () => 't' };
    expect(controlUrl(endpoint, 'abc')).toBe('ws://127.0.0.1:5/control?token=abc');
    expect(agentUrl(endpoint, 'abc')).toBe('ws://127.0.0.1:5/agent?token=abc');
  });
});
