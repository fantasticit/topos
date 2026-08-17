/**
 * 对端**粗暴断开**不得打死 sidecar。
 *
 * `http.Server` 只给它自己管着的连接挂了 `'error'`；一旦走 `'upgrade'`，Node 就把
 * 那个 socket 连同它的错误处理一起交出来。此后对端发一个 RST（页面刷新、客户端被杀、
 * dev server 热重载都会），socket 上就 emit 一个**没有监听者**的 `'error'`——
 * EventEmitter 对此的反应是抛出去，而 Node 22 对无人处理的异常的反应是退出进程。
 *
 * 用户实测到的正是这一形态：`app dev` 期间 host 反复以
 * `Unhandled 'error' event … read ECONNRESET` 死掉，对话跑不完。
 */
import { connect } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { startListening, type ListeningHost } from '@/listen.js';
import { mintToken } from '@/token.js';

import { tempHome } from './support.js';

const opened: ListeningHost[] = [];
const hosts: ToposHost[] = [];

afterEach(async () => {
  for (const item of opened.splice(0)) {
    await item.close();
  }
  for (const host of hosts.splice(0)) {
    host.dispose();
  }
});

async function listen(): Promise<ListeningHost> {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home });
  hosts.push(host);
  const listening = await startListening({ host, token: mintToken() });
  opened.push(listening);
  return listening;
}

/** 握手到 101 为止，返回那条裸 socket。 */
function upgraded(listening: ListeningHost, path: string): Promise<ReturnType<typeof connect>> {
  return new Promise((resolve, reject) => {
    const socket = connect(listening.port, '127.0.0.1', () => {
      socket.write(
        [
          `GET ${path} HTTP/1.1`,
          'Host: 127.0.0.1',
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==',
          'Sec-WebSocket-Version: 13',
          `x-topos-token: ${listening.token}`,
          '',
          '',
        ].join('\r\n'),
      );
    });
    socket.once('error', reject);
    socket.once('data', (chunk: Buffer) => {
      if (chunk.toString('utf8').includes('101')) {
        resolve(socket);
        return;
      }
      reject(new Error(`没有握手成功：${chunk.toString('utf8').slice(0, 40)}`));
    });
  });
}

/** 轮询等条件成立；到点仍不成立就交出 false。**不睡固定时长再断言**。 */
async function until(predicate: () => boolean, budgetMs = 2000): Promise<boolean> {
  for (let waited = 0; waited < budgetMs; waited += 20) {
    if (predicate()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return predicate();
}

describe('对端粗暴断开', () => {
  it.each([['/agent'], ['/control']])('%s 上的 RST 不会变成未捕获异常', async (path) => {
    const listening = await listen();
    const socket = await upgraded(listening, path);

    const crashes: unknown[] = [];
    const capture = (error: unknown): void => {
      crashes.push(error);
    };
    // 接住本该打死进程的那一下，好让"它发生了"变成一个断言而不是一次退出。
    process.on('uncaughtException', capture);
    try {
      socket.resetAndDestroy();
      // 服务端读到 RST 要一个事件循环；等到它出现，或等到预算用完。
      await until(() => crashes.length > 0, 1000);
    } finally {
      process.off('uncaughtException', capture);
    }

    expect(crashes).toEqual([]);
    // 连接死了，但服务还活着：一条坏连接只该毁掉它自己。
    const alive = await fetch(`http://127.0.0.1:${listening.port}/nope`, {
      headers: { 'x-topos-token': listening.token },
    });
    expect(alive.status).toBe(404);
  });
});
