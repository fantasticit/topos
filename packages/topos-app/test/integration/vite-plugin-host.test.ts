/**
 * **开发服务器这一侧的连接流程。**
 *
 * `topos-automation` §2 把宿主的就绪通知从 stdout 挪到了 stderr，并且**把令牌从那一行
 * 里摘掉了**（理由在 `@topos/host` 的 `main.ts`：daemon 由 launchd / systemd 拉起之后
 * stdout 的去处是一份没人管权限、也没人轮转的日志文件）。dev 这条路在那次改动里
 * 从头到尾没被考虑过，于是 `pnpm dev` 一直卡在「等待宿主 hello 超时」。
 *
 * 这一组用例守的是替代方案：**读盘上那份记录、兑一次引导凭据**，与桌面壳
 * （`packages/topos-desktop/src-tauri/src/daemon.rs` 的 `classify_endpoint` 与
 * `bootstrap_request`）逐档同义。
 */
import { spawnSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { Connect, Plugin, ViteDevServer } from 'vite';
import { describe, expect, it } from 'vitest';

import {
  HOST_DISCOVERY_PATH,
  HOST_TICKET_PATH,
  SIDECAR_ENTRIES,
  actionForEndpoint,
  awaitReachableEndpoint,
  connectSidecar,
  finalActionForEndpoint,
  onSidecarExit,
  redeemBootstrap,
  sidecarModuleUrl,
  toposHostPlugin,
  type EndpointRead,
  type HelloKeeper,
  type HostHello,
  type SidecarConnection,
  type SidecarRuntime,
} from '../../vite-plugin-host.js';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const CREDENTIAL = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function live(port = 51_658, bootstrap: string = CREDENTIAL): EndpointRead {
  return { endpoint: { bootstrap, pid: 4242, port }, state: 'live' };
}

function consumed(port = 51_658): EndpointRead {
  return { endpoint: { pid: 4242, port }, state: 'consumed' };
}

describe('端点五档各自怎么走', () => {
  it('`live`：拿盘上那份引导凭据去兑', () => {
    expect(actionForEndpoint(live(7))).toEqual({
      credential: CREDENTIAL,
      kind: 'redeem',
      port: 7,
    });
  });

  it('`consumed`：**照样发一次请求，只是不带凭据**——权威原因只有后台服务说得清', () => {
    const action = actionForEndpoint(consumed(7));
    expect(action).toEqual({ kind: 'redeem', port: 7 });
    // 这一条是判据本身：带上一份自造的凭据会把「另一个窗口连着」说成「凭证不对」。
    expect(action).not.toHaveProperty('credential');
  });

  it('`missing` / `stale`：先按需拉起一次，不是当场报错', () => {
    expect(actionForEndpoint({ state: 'missing' })).toEqual({ kind: 'launch' });
    expect(actionForEndpoint({ state: 'stale' })).toEqual({ kind: 'launch' });
  });

  it('`malformed`：**不拉、不发请求**——它多半意味着版本不一致', () => {
    expect(actionForEndpoint({ state: 'malformed' })).toEqual({
      failure: 'malformed',
      kind: 'reject',
    });
  });

  it('拉起过一次之后再读到 `missing` / `stale`，那就是真的失败了', () => {
    expect(finalActionForEndpoint({ state: 'missing' })).toEqual({
      failure: 'missing',
      kind: 'reject',
    });
    expect(finalActionForEndpoint({ state: 'stale' })).toEqual({
      failure: 'stale',
      kind: 'reject',
    });
  });
});

describe('等宿主写出连接信息', () => {
  /**
   * **判据是「可兑」，不是「文件在」。**
   *
   * 放宽成后者的后果很具体：上一次运行留下的陈旧记录里那个端口早已被内核收回，
   * 照着它连过去是把凭据发给一个陌生进程；而认不出的那一份连端口都读不出来。
   */
  it('陈旧与认不出的记录一律接着等，等到可兑的那一份为止', async () => {
    const reads: EndpointRead[] = [{ state: 'stale' }, { state: 'malformed' }, live(51_658)];
    let looked = 0;
    const slept: number[] = [];

    const read = await awaitReachableEndpoint({
      pause: async (ms) => {
        slept.push(ms);
      },
      read: async () => reads[Math.min(looked++, reads.length - 1)] as EndpointRead,
    });

    expect(read.state).toBe('live');
    expect(looked).toBe(3);
    // 轮询，不是「睡够 N 毫秒然后当它起来了」——每一轮之间都得让出去。
    expect(slept).toHaveLength(2);
  });

  /**
   * **自己起的那个进程写的记录，才作数。**
   *
   * 单实例互斥（`@topos/host` 的 `single-instance.ts`）落地之后，输掉那把锁的进程
   * **一个字节都不会写进 `<home>/daemon.json`**——盘上那份是**赢家的**：文件在、
   * 格式对、pid 活着。只判"够得着"的话，这里会一路轮询成功，然后拿着**别人的**
   * 引导凭据去兑：兑得成就连上了一个我们没起、也管不着的后台服务，兑不成则拿到
   * 一句和真实原因（我们的进程压根没抢到锁）毫无关系的失败。
   *
   * 判据取 `pid`：宿主往记录里写的就是它自己的进程号，而 `bin/topos-host.mjs`
   * 不 re-exec，所以那个号与我们 spawn 拿到的是同一个。
   */
  it('拉起来之后只认自己那个进程写的记录——赢了锁的别人那一份不算', async () => {
    const reads: EndpointRead[] = [
      { endpoint: { bootstrap: CREDENTIAL, pid: 999, port: 1 }, state: 'live' },
      { endpoint: { bootstrap: CREDENTIAL, pid: 4242, port: 51_658 }, state: 'live' },
    ];
    let looked = 0;

    const read = await awaitReachableEndpoint({
      expectPid: 4242,
      pause: async () => undefined,
      read: async () => reads[Math.min(looked++, reads.length - 1)] as EndpointRead,
    });

    expect(read.endpoint?.pid).toBe(4242);
    expect(read.endpoint?.port).toBe(51_658);
  });

  it('别人那份记录一直在、我们的进程输了锁退出：报的是退出，不是超时', async () => {
    await expect(
      awaitReachableEndpoint({
        exited: () => '退出码 1',
        expectPid: 4242,
        pause: async () => undefined,
        // 盘上一直是赢家那一份——够得着、pid 活着，只是不是我们的。
        read: async () => ({
          endpoint: { bootstrap: CREDENTIAL, pid: 999, port: 1 },
          state: 'live',
        }),
      }),
    ).rejects.toThrow(/退出码 1/);
  });

  it('`consumed` 同样算「够得着」：那一档要发请求去问原因，不能干等到超时', async () => {
    const read = await awaitReachableEndpoint({
      pause: async () => undefined,
      read: async () => consumed(),
    });
    expect(read.state).toBe('consumed');
  });

  it('子进程在写出记录之前就退出：当场说出来，不陪它等到超时', async () => {
    await expect(
      awaitReachableEndpoint({
        exited: () => '退出码 1',
        pause: async () => undefined,
        read: async () => ({ state: 'missing' }),
      }),
    ).rejects.toThrow(/退出码 1/);
  });

  it('超时有上限，且那一句说得出下一步', async () => {
    let clock = 0;
    await expect(
      awaitReachableEndpoint({
        now: () => (clock += 1_000),
        pause: async () => undefined,
        read: async () => ({ state: 'missing' }),
        timeoutMs: 3_000,
      }),
    ).rejects.toThrow(/开发服务器/);
  });
});

describe('兑一次引导凭据', () => {
  const paths = { bootstrapHeader: 'x-topos-bootstrap', bootstrapPath: '/bootstrap' };

  it('凭据走请求头、方法是 POST，换回来的那串就是会话凭证', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const token = await redeemBootstrap({
      ...paths,
      credential: CREDENTIAL,
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen.url = url;
        seen.init = init;
        return new Response(JSON.stringify({ token: 'session-abc' }), { status: 200 });
      }) as unknown as typeof fetch,
      port: 51_658,
    });

    expect(token).toBe('session-abc');
    expect(seen.url).toBe('http://127.0.0.1:51658/bootstrap');
    expect(seen.init?.method).toBe('POST');
    // **头，不是 query**：query 会进访问日志、进命令行历史。
    expect(seen.url).not.toContain(CREDENTIAL);
    expect((seen.init?.headers as Record<string, string>)['x-topos-bootstrap']).toBe(CREDENTIAL);
  });

  it('不带凭据那条路上一个头都不发——那正是去问权威原因的形态', async () => {
    let headers: Record<string, string> = { sentinel: '1' };
    await redeemBootstrap({
      ...paths,
      fetchImpl: (async (_url: string, init: RequestInit) => {
        headers = init.headers as Record<string, string>;
        return new Response(JSON.stringify({ token: 'session-abc' }), { status: 200 });
      }) as unknown as typeof fetch,
      port: 51_658,
    });
    expect(headers['x-topos-bootstrap']).toBeUndefined();
  });

  it('被拒时**原样转述后台服务那一句**，不在这里再措辞一遍', async () => {
    await expect(
      redeemBootstrap({
        ...paths,
        fetchImpl: (async () =>
          new Response(JSON.stringify({ message: '后台服务给的那一句。', reason: 'occupied' }), {
            status: 409,
          })) as unknown as typeof fetch,
        port: 51_658,
      }),
    ).rejects.toThrow('后台服务给的那一句。');
  });

  it('空令牌不算兑到了：它会被一路带到 URL 上，而现场看起来像「凭证是错的」', async () => {
    await expect(
      redeemBootstrap({
        ...paths,
        fetchImpl: (async () =>
          new Response(JSON.stringify({ token: '' }), { status: 200 })) as unknown as typeof fetch,
        port: 51_658,
      }),
    ).rejects.toThrow(/后台服务/);
  });

  it('连都连不上时自己措辞：那一档不在后台服务给得出的七档里', async () => {
    await expect(
      redeemBootstrap({
        ...paths,
        fetchImpl: (async () => {
          throw new Error('ECONNREFUSED');
        }) as unknown as typeof fetch,
        port: 51_658,
      }),
    ).rejects.toThrow(/ECONNREFUSED/);
  });
});

function runtimeOf(reads: readonly EndpointRead[]): SidecarRuntime {
  let looked = 0;
  return {
    bootstrapHeader: 'x-topos-bootstrap',
    bootstrapPath: '/bootstrap',
    failureMessage: (failure) => `失败档位：${failure}`,
    readEndpoint: async () => reads[Math.min(looked++, reads.length - 1)] as EndpointRead,
    resolveHome: () => '/tmp/home',
  };
}

describe('开发服务器起一次连接', () => {
  it('端口与令牌都来自这一次兑换——**空令牌不是可接受的结果**', async () => {
    const redeemed: (string | undefined)[] = [];
    const connection = await connectSidecar({
      launch: () => {
        throw new Error('这一档不该去拉起任何东西。');
      },
      log: () => undefined,
      redeem: async (_port, credential) => {
        redeemed.push(credential);
        return 'session-abc';
      },
      runtime: runtimeOf([live(51_658)]),
    });

    expect(connection.port).toBe(51_658);
    expect(connection.token).toBe('session-abc');
    expect(redeemed).toEqual([CREDENTIAL]);
  });

  it('已经有一个后台服务在跑：**复用它，并且说出来**，不去拉第二个', async () => {
    const lines: string[] = [];
    let launched = 0;
    const connection = await connectSidecar({
      launch: () => {
        launched += 1;
        throw new Error('不该走到这里。');
      },
      log: (line) => lines.push(line),
      redeem: async () => 'session-abc',
      runtime: runtimeOf([live(51_658)]),
    });

    expect(launched).toBe(0);
    expect(connection.reused).toBe(true);
    expect(connection.child).toBeUndefined();
    // 复用的那一个可能是比工作区旧的构建，这件事**必须有一行说得出来**。
    expect(lines.join('\n')).toContain('已在运行');
  });

  it('没有后台服务时才拉起一个，拉起之后接着轮询到可兑为止', async () => {
    let launched = 0;
    const connection = await connectSidecar({
      launch: () => {
        launched += 1;
        return { exited: () => undefined, child: undefined };
      },
      log: () => undefined,
      pause: async () => undefined,
      redeem: async () => 'session-abc',
      runtime: runtimeOf([{ state: 'missing' }, { state: 'missing' }, live(51_658)]),
    });

    expect(launched).toBe(1);
    expect(connection.reused).toBe(false);
    expect(connection.port).toBe(51_658);
    // 拉起来那条分支自己的兑换也要接上——两条分支各走各的 `redeem`，
    // 只测复用那一条的话，这一条上"忘了兑"不会有任何一处报错。
    expect(connection.token).toBe('session-abc');
  });

  it('认不出的记录：一次请求都不发，直接把那一档的原话交出来', async () => {
    await expect(
      connectSidecar({
        launch: () => {
          throw new Error('不该走到这里。');
        },
        log: () => undefined,
        redeem: async () => {
          throw new Error('不该走到这里。');
        },
        runtime: runtimeOf([{ state: 'malformed' }]),
      }),
    ).rejects.toThrow('失败档位：malformed');
  });
});

/**
 * **跨包的名字契约。**
 *
 * 这条路要的四样东西全在 `@topos/host` 的**转出面之外**（那个包只转出 `.`），
 * 因此开发服务器是按文件路径把它们拿进来的。代价是：那边改个名字，这边在
 * `pnpm dev` 真跑起来之前不会有任何一处报错——**上一次就是这么坏的**
 * （`sidecarHello` 改名 `daemonReadyLine`，dev 这条路没人碰过）。
 *
 * 这条用例把那次沉默补上：读宿主的源码，确认这四个名字还在。
 */
/* ------------------------------------------------------------------------- *
 * 开发服务器重启
 * ------------------------------------------------------------------------- */

/** 假的子进程：只记"挨过几刀"，因为那正是这一组要断言的东西。 */
class FakeChild extends EventEmitter {
  public kills = 0;

  public kill(): boolean {
    this.kills += 1;
    return true;
  }
}

/** 假的开发服务器。**`httpServer` 必须是个真事件源**——重启就是从它的 `close` 开始的。 */
function fakeServer(): {
  server: ViteDevServer;
  close: () => void;
  middlewares: Connect.NextHandleFunction[];
} {
  const httpServer = new EventEmitter();
  const middlewares: Connect.NextHandleFunction[] = [];
  const server = {
    httpServer,
    middlewares: {
      use: (handler: Connect.NextHandleFunction) => void middlewares.push(handler),
    },
  } as unknown as ViteDevServer;
  return { close: () => void httpServer.emit('close'), middlewares, server };
}

/**
 * 敲一次发现接口，把它报出来的东西取回来。
 *
 * **这是"界面此刻连不连得上"在这一侧唯一的出口**：`/__topos-host` 报空，页面就走
 * "没有后台服务"那条降级路。断言它，比断言插件内部那点状态有区分力得多。
 */
function discovered(middlewares: readonly Connect.NextHandleFunction[]): Record<string, unknown> {
  let body = '';
  const response = {
    end: (chunk?: string) => {
      body = chunk ?? '';
    },
    setHeader: () => undefined,
  } as unknown as ServerResponse;
  for (const handler of middlewares) {
    let passed = false;
    handler({ url: HOST_DISCOVERY_PATH } as IncomingMessage, response, () => {
      passed = true;
    });
    if (!passed) {
      break;
    }
  }
  return JSON.parse(body === '' ? '{}' : body) as Record<string, unknown>;
}

/** 用例自己的那一格，不碰进程全局那一份——否则前后两条用例会互相串。 */
function memoryKeeper(): HelloKeeper {
  let kept: HostHello | undefined;
  return {
    read: () => kept,
    write: (hello) => {
      kept = hello;
    },
  };
}

/** 已经死掉的那份带过来的连接：探它必然失败。**用例里不许真去敲端口。** */
const ticketDead = (async () => {
  throw new Error('ECONNREFUSED');
}) as unknown as typeof fetch;

/**
 * 轮询到条件成立。**不是"睡够 N 毫秒然后当它成了"**——重新拉起要先探一次上一条连接，
 * 那是一次异步往返，快慢取决于调度而不是时钟。
 */
async function until(what: string, ready: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!ready()) {
    if (Date.now() >= deadline) {
      throw new Error(`等不到「${what}」，超时 ${timeoutMs}ms。`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }
}

/**
 * 让调度器把在途的那几轮跑完。
 *
 * 断言"**不该**发生的事"没有别的写法：总得给它一个真发生得了的窗口。窗口够不够宽由
 * 它的正面对照担保——「关掉之前后台服务退出：由这一份实例重新拉起」那一条走的是同一条
 * 异步路径，而它在同样的窗口里稳定完成。
 */
async function flushTicks(rounds = 20): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }
}

/** 把 `fetch` 换成给定的应答，跑完一段再原样换回来。 */
async function withFetch(impl: typeof fetch, body: () => Promise<void>): Promise<void> {
  const real = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    await body();
  } finally {
    globalThis.fetch = real;
  }
}

async function configure(plugin: Plugin, server: ViteDevServer): Promise<void> {
  const hook = plugin.configureServer;
  if (typeof hook !== 'function') {
    throw new Error('configureServer 不再是一个函数钩子，这一组用例的前提没了。');
  }
  await hook.call({} as never, server);
}

function connectionOf(child: FakeChild): SidecarConnection {
  return {
    child: child as unknown as ChildProcess,
    port: 51_658,
    reused: false,
    token: 'session-abc',
  };
}

/**
 * **这一组守的是"`pnpm dev` 一重启，后台服务就没了"。**
 *
 * Vite 每次重启开发服务器都先关掉 `httpServer`，然后重新求值配置、重新跑一遍插件工厂。
 * 从前 `close` 上挂的是 `state.child?.kill()`，于是重启 = 杀掉后台服务再起一个；而这
 * 两件事没有先后保证，实测拿到过的现场是：新实例读到旧后台服务那份还没被删的记录，
 * 判为"已在运行"直接连上去、还成功换到了票据，**101 毫秒后**旧实例那一刀落下，
 * 开发服务器就连着一具尸体，且复用那条路上没有任何一处会把它重新拉起来。
 */
describe('开发服务器重启', () => {
  it('Tauri 桌面开发模式由壳统一管理后台服务，Vite 不再重复兑换凭据', async () => {
    const previous = process.env.TAURI_ENV_PLATFORM;
    process.env.TAURI_ENV_PLATFORM = 'darwin';
    let opened = 0;
    const plugin = toposHostPlugin({
      keep: memoryKeeper(),
      open: async () => {
        opened += 1;
        return connectionOf(new FakeChild());
      },
    });
    const { middlewares, server } = fakeServer();

    try {
      await configure(plugin, server);
    } finally {
      if (previous === undefined) {
        delete process.env.TAURI_ENV_PLATFORM;
      } else {
        process.env.TAURI_ENV_PLATFORM = previous;
      }
    }

    expect(opened).toBe(0);
    expect(middlewares).toEqual([]);
  });

  it('关掉 httpServer：后台服务一个信号都不该收到', async () => {
    const child = new FakeChild();
    const plugin = toposHostPlugin({ keep: memoryKeeper(), open: async () => connectionOf(child) });
    const { close, server } = fakeServer();

    await configure(plugin, server);
    close();

    // 这一条就是正判据本身：把 `state.child?.kill()` 装回 `close` 上，它必须红。
    expect(child.kills).toBe(0);
  });

  it('关掉之前后台服务退出：由这一份实例重新拉起', async () => {
    const child = new FakeChild();
    let opened = 0;
    const plugin = toposHostPlugin({
      keep: memoryKeeper(),
      open: async () => {
        opened += 1;
        return connectionOf(child);
      },
    });
    const { server } = fakeServer();

    await configure(plugin, server);
    await withFetch(ticketDead, async () => {
      child.emit('exit', 1, null);
      await until('后台服务被重新拉起', () => opened === 2);
    });

    // 没有这一条，下一条（退休之后不再拉起）用"根本就不会拉起"也能过。
    expect(opened).toBe(2);
  });

  it('关掉之后这一份实例退休：后台服务再退出，也不由它重新拉起', async () => {
    const child = new FakeChild();
    let opened = 0;
    const plugin = toposHostPlugin({
      keep: memoryKeeper(),
      open: async () => {
        opened += 1;
        return connectionOf(child);
      },
    });
    const { close, server } = fakeServer();

    await configure(plugin, server);
    close();
    await withFetch(ticketDead, async () => {
      child.emit('exit', 1, null);
      await flushTicks();
    });

    expect(opened).toBe(1);
    expect(child.kills).toBe(0);
  });

  it('重启多少次，都不往当前进程上多挂一个退出钩子', async () => {
    const before = process.listenerCount('exit');
    for (let round = 0; round < 3; round += 1) {
      const plugin = toposHostPlugin({
        keep: memoryKeeper(),
        open: async () => connectionOf(new FakeChild()),
      });
      const { close, server } = fakeServer();
      await configure(plugin, server);
      close();
    }
    /*
     * 从前每一份插件实例都 `process.once('exit', kill)`，而重启一次就换一份新实例——
     * 挂到第十一次开始刷 MaxListenersExceededWarning，且那些钩子引用的全是已经退休的
     * 状态。这一条对着"钩子没删干净"是有区分力的：装回去，它立刻红。
     */
    expect(process.listenerCount('exit')).toBe(before);
  });
});

/**
 * **重启之后界面还连不连得上。**
 *
 * 这一节守的是那条死路：引导凭据是一次性的，而后台服务重铸它的唯一时机是「真的有客户端
 * 连上来过、并且全部断开之后」（`@topos/host` 的 `bootstrap-credential.ts` 里
 * `clientClosed` 那条写明了理由的裁决）。开发服务器第一次启动就把它兑掉了，却**从不
 * 建立 WebSocket**——建连接的是页面。于是浏览器只要没打开过，盘上那份记录就永远停在
 * "已被取走"，重启后再兑一次必然被拒。
 *
 * 从前这条死路看不见，是因为重启会顺手把后台服务杀掉、下一个进程重新铸一份新的：
 * 那次 churn 一直在替它打掩护。所以"重启不再杀"与"重启不再重兑"必须同一刀落地。
 */
describe('重启之后接着用上一次那条连接', () => {
  const ticketOk = (async () =>
    new Response(JSON.stringify({ ticket: 'ticket-1' }), {
      status: 200,
    })) as unknown as typeof fetch;

  it('不再兑一次引导凭据，发现接口报的还是同一个端口', async () => {
    const keep = memoryKeeper();
    let opened = 0;
    const open = async (): Promise<SidecarConnection> => {
      opened += 1;
      return connectionOf(new FakeChild());
    };
    const first = fakeServer();
    await configure(toposHostPlugin({ keep, open }), first.server);
    first.close();

    const second = fakeServer();
    await withFetch(ticketOk, async () => {
      await configure(toposHostPlugin({ keep, open }), second.server);
    });

    // 重启那一次一个字节都没往后台服务的引导路上发——`opened` 还停在 1。
    expect(opened).toBe(1);
    expect(discovered(second.middlewares)).toEqual({ port: 51_658 });
  });

  it('带过来的那条连接已经死了：清掉，走完整的那条路重新连', async () => {
    const keep = memoryKeeper();
    let opened = 0;
    const open = async (): Promise<SidecarConnection> => {
      opened += 1;
      return connectionOf(new FakeChild());
    };
    const first = fakeServer();
    await configure(toposHostPlugin({ keep, open }), first.server);
    first.close();

    const second = fakeServer();
    await withFetch(ticketDead, async () => {
      await configure(toposHostPlugin({ keep, open }), second.server);
    });

    // 没有这一条，上一条用"永远接着用那份记着的东西"也能过——包括那份已经死掉的。
    expect(opened).toBe(2);
    expect(discovered(second.middlewares)).toEqual({ port: 51_658 });
  });
});

/**
 * **一份已经退休的实例不许再往共享那一格里写。**
 *
 * `keep` 是**跨实例共享**的（缺省实现挂在 `globalThis` 上，那正是它跨重启活着的方式），
 * 而 `open()` 里那一轮轮询上限是 30 秒。开发者在这 30 秒里改一下 `vite.config.ts` 就够了：
 * 这一份实例退休、新的一份起来并连上、把自己那份 hello 写进 `keep`；此刻旧实例的
 * `open()` 才落地。
 *
 * 失败那一支从前**无条件** `keep.write(undefined)`，抹掉的是新实例那份还活着的连接。
 * 后果不是"少了一格缓存"：下一次重启不再复用，转而重兑盘上那份**一次性**引导凭据，
 * 而它早被兑掉了——界面从此收到「本次连接请求没有附带接入凭证」，直到把后台服务
 * 整个停掉。那条死路在本文件 {@link bootSidecar} 上方那段注释里有完整论证。
 */
describe('退休之后 open 才落地', () => {
  /** 新实例已经连上并写进共享格子的那份连接。 */
  const NEWER: HostHello = { port: 62_001, token: 'session-newer' };

  /** 一个**捏在用例手里**的 `open`：什么时候成、什么时候败由这里说了算。 */
  function pendingOpen(): {
    open: () => Promise<SidecarConnection>;
    settle: (outcome: SidecarConnection | Error) => void;
  } {
    let land: (outcome: SidecarConnection | Error) => void = () => undefined;
    const promise = new Promise<SidecarConnection>((resolve, reject) => {
      land = (outcome) => {
        if (outcome instanceof Error) {
          reject(outcome);
          return;
        }
        resolve(outcome);
      };
    });
    return { open: () => promise, settle: land };
  }

  it('失败那一支不许抹掉新实例写进去的那条连接', async () => {
    const keep = memoryKeeper();
    const { open, settle } = pendingOpen();
    const { close, server } = fakeServer();
    const booting = configure(toposHostPlugin({ keep, open }), server);

    // 开发者改了配置：这一份退休，新的一份连上并占住共享那一格。
    close();
    keep.write(NEWER);
    settle(new Error('等待宿主写出连接信息超时'));
    await booting;

    expect(keep.read()).toEqual(NEWER);
  });

  it('成功那一支同样不许拿旧连接盖掉新的', async () => {
    const keep = memoryKeeper();
    const { open, settle } = pendingOpen();
    const { close, server } = fakeServer();
    const booting = configure(toposHostPlugin({ keep, open }), server);

    close();
    keep.write(NEWER);
    settle(connectionOf(new FakeChild()));
    await booting;

    // `connectionOf` 报的是 51658，新实例那份是 62001——盖掉了就看得出来。
    expect(keep.read()).toEqual(NEWER);
  });

  /**
   * **对照：没退休时那两支照旧写。** 没有这一条，把 `bootSidecar` 整个改成空函数
   * 也能让上面两条全绿，而那是"开发服务器从此连不上任何东西"。
   */
  it('没退休时失败照旧清空、成功照旧记下', async () => {
    const dead = memoryKeeper();
    dead.write(NEWER);
    await configure(
      toposHostPlugin({
        keep: dead,
        open: async () => {
          throw new Error('连不上');
        },
      }),
      fakeServer().server,
    ).catch(() => undefined);
    expect(dead.read()).toBeUndefined();

    const live = memoryKeeper();
    const alive = fakeServer();
    await configure(
      toposHostPlugin({ keep: live, open: async () => connectionOf(new FakeChild()) }),
      alive.server,
    );
    expect(live.read()).toEqual({ port: 51_658, token: 'session-abc' });
    expect(discovered(alive.middlewares)).toEqual({ port: 51_658 });
  });
});

/**
 * **探针探的，就是真正会被 import 的那几个文件。**
 *
 * 只探 `dist/main.js` 时覆盖率是三分之一：`importable` 那条注释花两小时换来的事故
 * （半成品产物、文件全在、`existsSync` 全过、import 期抛 `SyntaxError`）只要落在另外
 * 两个文件上，探针照样放行、不重建，而抛出来的那句 `SyntaxError` 一个字都不在
 * `missingExportText` 那三句可行动的话里。
 */
describe('宿主产物的那三个入口', () => {
  it('三个都在这张表上——探针与真正的 import 读的是同一份', () => {
    expect([...SIDECAR_ENTRIES]).toEqual([
      'dist/main.js',
      'dist/daemon-endpoint.js',
      'dist/bootstrap-credential.js',
    ]);
  });

  /**
   * **模块 URL 带缓存键。**
   *
   * 不带的话，「Vite 重启前后是同一个 Node 进程」这条前提会连同 ESM 的模块缓存一起
   * 生效：开发者重建了 `@topos/host` 再重启开发服务器，拿回来的仍是旧模块对象——
   * 而这正是排障时的处境。
   */
  it('同一个文件、两次启动，URL 不是同一个', () => {
    const first = sidecarModuleUrl('/repo/packages/topos-host', 'dist/main.js', 1);
    const second = sidecarModuleUrl('/repo/packages/topos-host', 'dist/main.js', 2);

    expect(first).not.toBe(second);
    // 变的只许是缓存键：路径部分两次必须一模一样，否则它指的是另一个文件。
    expect([first.split('?')[0], second.split('?')[0]]).toEqual([
      pathToFileURL('/repo/packages/topos-host/dist/main.js').href,
      pathToFileURL('/repo/packages/topos-host/dist/main.js').href,
    ]);
  });
});

/**
 * **配置依赖图里不许有前端源文件。**
 *
 * Vite 用 esbuild 打包 `vite.config.ts`，把打包图里每一个输入都记进
 * `configFileDependencies` 并逐个监听；判据在它的 `handleHMRUpdate` 里就是
 * `isConfig || isConfigDependency || isEnv` 那一行——落在这三者里的改动一律
 * `restarting server...`，其余一律只走 HMR。**这个开发服务器没有别的重启触发点**：
 * 包里没有 `.env`（全仓唯一那份在 `@topos/core`，不在 `envDir` 底下），也没有任何一处
 * 调 `server.restart()`。
 *
 * 于是"改一个前端源文件就重启整个开发服务器"这件事，唯一的来源就是这张图。
 * 插件从前静态 import 了 `src/host-endpoint.ts` 与 `src/host-watch.ts`，两个都在图里。
 */
/**
 * 图要**问 Vite 自己**，不能照着 import 语句数——真正被记进去的是 esbuild 打包图里的
 * 输入，`import type` 会被擦掉、动态与静态也不一样，用眼睛数必然算错。
 *
 * 这一步开在子进程里：`resolveConfig` 要跑 esbuild，而 esbuild 在 jsdom 环境下起不来
 * （它检查 `new TextEncoder().encode('') instanceof Uint8Array`，jsdom 里那是另一个
 * 领域的 `Uint8Array`，判为假就当场拒绝运行）。这个包的用例默认环境就是 jsdom。
 */
function configFileDependencies(): readonly string[] {
  const probe = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "const { resolveConfig } = await import('vite');" +
        "const config = await resolveConfig({ configFile: process.cwd() + '/vite.config.ts', root: process.cwd() }, 'serve');" +
        "process.stdout.write('DEPS' + JSON.stringify(config.configFileDependencies));",
    ],
    { cwd: APP_ROOT, encoding: 'utf8' },
  );
  const marker = probe.stdout.indexOf('DEPS');
  if (probe.status !== 0 || marker < 0) {
    throw new Error(`量不到配置依赖图：${probe.stdout}\n${probe.stderr}`);
  }
  return JSON.parse(probe.stdout.slice(marker + 4)) as readonly string[];
}

describe('配置依赖图', () => {
  const deps = configFileDependencies();

  it('里面一个前端源文件都没有', () => {
    const fromSrc = deps.filter((file) => file.replace(/\\/gu, '/').includes('/topos-app/src/'));
    expect(fromSrc).toEqual([]);
  });

  it('图本身是活的——空图会让上一条无条件通过', () => {
    expect(deps.filter((file) => file.endsWith('vite.config.ts'))).toHaveLength(1);
    expect(deps.filter((file) => file.endsWith('vite-plugin-host.ts'))).toHaveLength(1);
  });
});

/**
 * **摘掉那条 import 的代价，由这一节兜着。**
 *
 * 两个路径现在有两份：一份在插件里（发现接口与换票口挂在这两条路上），一份在
 * `src/host-endpoint.ts` 里（界面照着它去敲）。对不上的后果不是报错，是界面把请求
 * 发到一条没人应答的路上——`discoverHostEndpoint` 会静默走到"没有宿主"那条降级路，
 * 而没有任何一处说得出为什么。
 */
describe('开发服务器的两条路与界面对得上', () => {
  const source = readFileSync(path.join(APP_ROOT, 'src/platform/host/host-endpoint.ts'), 'utf8');

  it('发现接口的路径逐字一致', () => {
    expect(source).toContain(`export const HOST_DISCOVERY_PATH = '${HOST_DISCOVERY_PATH}';`);
  });

  it('换票口的路径逐字一致', () => {
    expect(source).toContain(`export const HOST_TICKET_PATH = '${HOST_TICKET_PATH}';`);
  });
});

/**
 * `onSidecarExit` 从 `src/host-watch.ts` 搬了过来（它的唯一使用者一直是这个插件），
 * 用例跟着搬。判据的**含义**也随之变了：从"我们正要把它杀掉"变成"这一份插件实例
 * 已经退休"——而退休不再意味着那个进程要没了。
 */
describe('后台服务退出之后拉不拉', () => {
  it('没退休就拉，退休了就不拉', () => {
    let spawned = 0;
    const bump = (): void => {
      spawned += 1;
    };
    onSidecarExit(() => false, bump)();
    onSidecarExit(() => true, bump)();
    expect(spawned).toBe(1);
  });
});

describe('宿主那一侧的名字', () => {
  const hostSrc = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../topos-host/src',
  );
  const read = (file: string): string => readFileSync(path.join(hostSrc, file), 'utf8');

  it('`resolveStartup` 还是数据根的那一处主人', () => {
    expect(read('main.ts')).toContain('export function resolveStartup(');
  });

  it('`readDaemonEndpoint` 还在，且五档一档不少', () => {
    const source = read('daemon-endpoint.ts');
    expect(source).toContain('export async function readDaemonEndpoint(');
    for (const state of ['missing', 'malformed', 'stale', 'consumed', 'live']) {
      expect(source).toContain(`state: '${state}'`);
    }
  });

  it('`bootstrapFailureMessage` 与兑换那条路的两个字面量还在', () => {
    const source = read('bootstrap-credential.ts');
    expect(source).toContain('export function bootstrapFailureMessage(');
    expect(source).toContain("export const BOOTSTRAP_PATH = '/bootstrap'");
    expect(source).toContain("export const BOOTSTRAP_HEADER = 'x-topos-bootstrap'");
  });
});
