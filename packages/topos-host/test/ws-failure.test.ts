/**
 * **一条消息处理失败，不许打死整个 sidecar。**
 *
 * ## 这条是被实测逼出来的
 *
 * `attachWs` 收到文本帧后是 `void onText(...)`——`onText` 是 async，`void` 把
 * 那个 promise 丢掉，于是它 reject 时就是一个无人处理的 rejection，
 * 而 Node 22 对此的默认反应是**打印堆栈并退出进程**。
 *
 * 控制通道有 JSON-RPC 的 try/catch 兜着，agent 通道那一路是裸调：客户端订阅一个
 * 内存里没有的会话，`host.attach` 抛出，**整个 sidecar 连同其余所有会话一起死**。
 * 用户看到的是一串 `ECONNRESET` 与 `Node.js v22.17.0`。
 *
 * 源头那个抛出已经修掉了（历史会话不再抛），但这一层必须独立成立：
 * 它防的是**整整一类**问题，而不只是那一个。
 */
import { PassThrough } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { attachWs } from '@/ws.js';

/** 造一个能收数据的双工流，并把一条文本帧喂进去。 */
function feedText(text: string): { socket: PassThrough; feed: () => void } {
  const socket = new PassThrough();
  const payload = Buffer.from(text, 'utf8');
  // 最小的未掩码文本帧：FIN + opcode 1，长度直接写在第二个字节里。
  const frame = Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  return { socket, feed: () => socket.write(frame) };
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

describe('消息处理抛错', () => {
  it('交给调用方的错误出口，而不是变成一个无人处理的 rejection', async () => {
    const { socket, feed } = feedText('炸一下');
    const seen: unknown[] = [];
    attachWs(
      socket,
      async () => {
        throw new Error('处理这条消息时炸了');
      },
      (error) => {
        seen.push(error);
      },
    );

    feed();
    await settle();

    expect(seen).toHaveLength(1);
    expect((seen[0] as Error).message).toContain('炸了');
  });

  it('抛过之后**连接还在**：后一条消息照常处理', async () => {
    const { socket, feed } = feedText('第一条');
    const handled: string[] = [];
    let first = true;
    attachWs(
      socket,
      async (text) => {
        if (first) {
          first = false;
          throw new Error('第一条炸了');
        }
        handled.push(text);
      },
      () => undefined,
    );

    feed();
    await settle();
    const second = Buffer.from('第二条', 'utf8');
    socket.write(Buffer.concat([Buffer.from([0x81, second.length]), second]));
    await settle();

    // 一条坏消息就把这条连接废掉，等价于用户得重启客户端。
    expect(handled).toEqual(['第二条']);
  });

  it('不给错误出口时也不炸——调用方没接，不该由它决定进程死活', async () => {
    const { socket, feed } = feedText('没人接');
    attachWs(socket, async () => {
      throw new Error('照样炸');
    });

    feed();

    await expect(settle()).resolves.toBeUndefined();
  });
});
