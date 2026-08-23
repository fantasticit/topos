/**
 * **一条消息处理失败，不许打死整个 sidecar。**
 *
 * ## 这条是被实测逼出来的
 *
 * 会话列表开始带上盘上的历史会话之后，客户端会对每一条 `attach`。而历史会话
 * 不在内存表里，`framesAfter` 走 `require()` 直接抛——那个抛出发生在 WS 的
 * 消息回调里，**没有任何人捕获**，于是 Node 以 unhandled error 杀掉进程。
 *
 * 用户看到的是一串 `ECONNRESET` 与 `Node.js v22.17.0`：不是某个会话打不开，
 * 是**整个客户端连同其余所有会话一起死了**。
 *
 * ## 两条判据
 *
 *  1. attach 一个内存里没有的会话是**正常状态**（它已经结束了，帧在会话日志里，
 *     不在内存），不该抛；
 *  2. 就算某条消息真的抛了，进程也得活着——这一条防的是整整一类问题，
 *     而不只是上面那一个。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { openWorkspace, tempHome } from './support.js';

const listeners: { close(): Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(listeners.splice(0).map((one) => one.close().catch(() => undefined)));
});

describe('attach 一个不在内存里的会话', () => {
  it('不抛——历史会话没有内存帧，那是正常状态不是错误', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await openWorkspace(host);

      expect(() => {
        host.attach(() => undefined, '盘上留下的那个', 0);
      }).not.toThrow();
    } finally {
      host.dispose();
    }
  });

  /**
   * **不抛还不够，登记还得真的生效。**
   *
   * 帧只发给"订阅了这个会话"的监听器（`emitFrame` 按 `attached` 过滤）。
   * 若为了不抛而在未知会话上直接返回、连登记都跳过，用户点开一个历史会话、
   * 它随后又跑起来时，界面会永远停在打开那一刻——比抛错更难查。
   */
  it('照样登记订阅：这个会话之后真的跑起来时，帧要送得到', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await openWorkspace(host);
      const seen: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope): void => {
        seen.push(envelope);
      };
      const stop = host.onEnvelope(listener);

      // 订阅在会话出现**之前**：这正是历史会话那一路的形态。
      host.attach(listener, 's-later', 0);
      await host.createSession('s-later', 'w1');
      seen.length = 0;
      host.emitFrame('s-later', { seq: 1, kind: 'event', event: { type: 'run.started' } } as never);
      stop();

      expect(
        seen.filter((one) => 'sessionId' in one && one.sessionId === 's-later').length,
      ).toBeGreaterThan(0);
    } finally {
      host.dispose();
    }
  });
});

describe('消息处理抛错不打死进程', () => {
  it('一条会抛的 attach 之后，连接还活着、后续消息照常应答', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    const token = mintToken();
    const listening = await startListening({ host, token });
    listeners.push(listening);
    await openWorkspace(host);
    await host.createSession('live', 'w1');
    // 把 attach 变成一个必然抛的操作：本条要证的是"抛了也不死"，
    // 而不是某一个具体的抛法。
    const original = host.attach.bind(host);
    let first = true;
    host.attach = (listener, sessionId, fromSeq) => {
      if (first) {
        first = false;
        throw new Error('故意炸一次');
      }
      original(listener, sessionId, fromSeq);
    };

    const phase = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`${listening.agentUrl}?token=${token}`);
      const timer = setTimeout(() => {
        reject(new Error('等不到应答：连接多半随进程一起没了'));
      }, 4_000);
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('agent ws'));
      });
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'attach', sessionId: 'live' }));
        ws.send(JSON.stringify({ type: 'attach', sessionId: 'live' }));
      });
      ws.addEventListener('message', (event) => {
        const body = JSON.parse(String(event.data)) as { type?: string; phase?: string };
        if (body.type === 'status' && body.phase !== undefined) {
          clearTimeout(timer);
          ws.close();
          resolve(body.phase);
        }
      });
    });

    expect(phase).toBe('idle');
    host.dispose();
  });
});
