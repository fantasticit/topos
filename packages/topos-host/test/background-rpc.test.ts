/**
 * **后台进程的控制面**：列出来、停掉。
 *
 * ## 为什么要新开这两条
 *
 * 在此之前，长驻进程是这个产品里**只有模型看得见**的东西：注册表挂在会话上
 * （`session-pools.ts`），而 `BackgroundPool` 刻意只有 `of / drop / dropAll`，宿主自己
 * 都没有一条只读的路把它交出去。界面上因此一个位置都没有——用户唯一能看到它的场合，
 * 是模型碰巧调了一次 `BackgroundOutput`，而那张卡片上连命令都没有。
 *
 * 用户报的那句话是从模型自己的发言里摘出来的：「chromium 早就装好了，那个后台任务
 * 其实在空转，收掉它」。**一个空转的进程不该只有模型偶然发现。**
 *
 * ## 为什么是 RPC 而不是协议事件
 *
 * 推送要在 `KNOWN_EVENT_TYPES` 加一档并抬次版本，而**进程落终态这件事发生在任何运行
 * 之外**——甚至可能没有活着的运行。那时要发帧，只能借一个已经 `dropJournal` 掉的
 * journal，而那正是本仓已证实的泄漏形态（成员超时那条痕因此走的是 stderr 不是帧，
 * `session-pools.ts` 的 `onTimeout` 上写着原委）。所以这里是**客户端问、宿主答**。
 *
 * ## 三条要钉死的性质
 *
 *  1. **`list` 不得凭空造出一份池子。** `BackgroundPool.of` 是"没有就新建"，拿它去应付
 *     一条只读查询，等于每问一个没跑过后台进程的会话就在宿主里留一条永不回收的空记录。
 *  2. **命令原样出去。** 界面上用户要看的就是这个，它在注册表里本来就有。
 *  3. **停不掉要说得出是哪一种。** 「这个进程已经不在了」与「没有这条会话」是两句完全
 *     不同的话，都表现为"找不到"。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, withHost } from './support.js';

/** 一条长驻命令的原文。本文件不真起进程——测的是控制面，不是运行器。 */
const SERVICE = 'pnpm --filter @topos/app dev --host 127.0.0.1 --port 5173';

/**
 * **永不 settle 的运行器替身**：一条长驻进程在被收走之前的样子，就是这个。
 *
 * 用替身而不是真起一个 `setInterval` 的 node：真进程会把"它到底死没死"变成一件要等的
 * 事，于是用例要么加固定墙钟 sleep（本仓明令不算等待），要么在满负载的机器上假红。
 */
const pendingRunner = {
  run: () => new Promise<never>(() => undefined),
};

interface ProcessRow {
  readonly command: string;
  readonly status: string;
  readonly startedAt: number;
  readonly exitCode?: number | null;
  readonly reason?: string;
}

async function call(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<{ result?: unknown; error?: { message: string; data?: { code?: string } } }> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  return reply as { result?: unknown; error?: { message: string; data?: { code?: string } } };
}

async function listed(host: ToposHost, sessionId: string): Promise<readonly ProcessRow[]> {
  const reply = await call(host, 'session.background.list', { sessionId });
  if (reply.result === undefined) {
    throw new Error(`session.background.list 没有回结果：${JSON.stringify(reply.error)}`);
  }
  return (reply.result as { processes: readonly ProcessRow[] }).processes;
}

/** 直接往那条会话的注册表里挂一条，跳过整轮模型——本文件测的是控制面不是循环。 */
function startService(host: ToposHost, sessionId: string): { id: string } {
  return host.background.of(sessionId).start({
    command: SERVICE,
    runner: pendingRunner,
    request: { argv: ['/bin/bash', '--norc', '-c', SERVICE], cwd: '/ws', env: {} },
  });
}

describe('session.background.list', () => {
  it('把命令、状态与起始时刻原样交出去——界面要画的就是这三样', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('bg', 'w1');
      startService(host, 'bg');

      const rows = await listed(host, 'bg');

      expect(rows).toHaveLength(1);
      expect(rows[0]?.command).toBe(SERVICE);
      expect(rows[0]?.status).toBe('running');
      expect(rows[0]?.startedAt).toBeGreaterThan(0);
      host.background.of('bg').killAll();
    });
  });

  it('没跑过后台进程的会话回空清单，且不因为问了一次就多出一份池子', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('quiet', 'w1');

      expect(await listed(host, 'quiet')).toEqual([]);
      /*
       * **判据落在池子的身份上，不落在清单为空上。**
       *
       * `of` 是"没有就新建"，拿它应付一条只读查询的话，这里照样回空数组——两种实现
       * 在返回值上一模一样，而其中一种每问一次就在宿主里留一条永不回收的空记录。
       * 所以断言 `peek`：问完之后这条会话**仍然没有**自己的那份注册表。
       */
      expect(host.background.peek('quiet')).toBeUndefined();
    });
  });

  it('缺 sessionId 直接拒，不猜"当前那条"', async () => {
    await withHost(async (host) => {
      const reply = await call(host, 'session.background.list', {});

      expect(reply.result).toBeUndefined();
      expect(reply.error).toBeDefined();
    });
  });
});

describe('session.background.kill', () => {
  it('停掉之后那一条落终态，并把停掉后的样子回给调用方', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('bg', 'w1');
      const started = startService(host, 'bg');

      const reply = await call(host, 'session.background.kill', {
        sessionId: 'bg',
        processId: started.id,
      });
      const row = (reply.result as { process: ProcessRow } | undefined)?.process;

      expect(row?.status).toBe('killed');
      expect(row?.command).toBe(SERVICE);
      expect((await listed(host, 'bg')).map((one) => one.status)).toEqual(['killed']);
    });
  });

  it('那条进程已经不在了要说得出口，不能静悄悄当成停掉了', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('bg', 'w1');

      const reply = await call(host, 'session.background.kill', {
        sessionId: 'bg',
        processId: 'bg_404',
      });

      expect(reply.result).toBeUndefined();
      // 领域码在 `data.code` 上，JSON-RPC 的 `code` 是那个数字（`control.ts` 的 `failure`）。
      expect(reply.error?.data?.code).toBe('BACKGROUND_PROCESS_GONE');
      // 三段式的第三段：用户此刻真做得到的那个动作。判据是**有没有那一段**，不是它写了什么。
      expect(reply.error?.message.length).toBeGreaterThan(20);
    });
  });

  it('停掉一条已经收场的不报错——它本来就已经是要的那个结果', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('bg', 'w1');
      const started = startService(host, 'bg');
      host.background.of('bg').kill(started.id);

      const reply = await call(host, 'session.background.kill', {
        sessionId: 'bg',
        processId: started.id,
      });

      expect((reply.result as { process: ProcessRow } | undefined)?.process.status).toBe('killed');
    });
  });
});
