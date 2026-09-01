/**
 * **点开一个历史会话，得看见它当初的内容。**
 *
 * ## 根因
 *
 * `attach` 只发内存里的帧（`framesAfter` / `journal.resume`）。而会话表是纯内存的，
 * 进程一重启就空了——昨天那个会话在盘上有完整日志，在内存里一帧都没有。
 * 于是 attach 走完全程什么都没发，界面上是**一片空白**：会话列表里明明列着它。
 *
 * ## 为什么是投影不是回放
 *
 * 会话日志里没有协议帧，只有会话事实。这里做的是一次**投影**（与 `topos replay`
 * 同一套 `replayEvents`），所以它不敢报原运行的结局——那条事实日志里根本没有。
 *
 * ## 两条边界
 *
 *  1. 内存里**有**帧的会话不许回放：那是正在跑的直播，补一份历史进去等于内容翻倍；
 *  2. 回放只发给**发起 attach 的那个监听器**，不广播、不记进已发序号表——
 *     它不是一次新的运行，别人不该收到。
 */
import { openSessionLog } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { openWorkspace, tempHome, withHost } from './support.js';

type Host = Parameters<Parameters<typeof withHost>[0]>[0];

/** 往盘上造一个"上次留下的"会话。 */
async function seedHistory(host: Host, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  const log = openSessionLog({ store: workspace.events, sessionId });
  await log.append([
    { type: 'session.started', sessionId },
    { type: 'user.message', text: '昨天说的那件事', at: 1_700_000_000_000 },
    { type: 'assistant.message', text: '我记得，接着说' },
  ] as never);
}

/** 把收到的信封里所有文本抠出来拼一起，断言只看内容不看结构。 */
function textOf(seen: readonly unknown[]): string {
  return seen.map((envelope) => JSON.stringify(envelope)).join('');
}

describe('attach 一个历史会话', () => {
  it('把会话日志投影成帧发过去——不然界面上是一片空白', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedHistory(host, 'old');

      const seen: unknown[] = [];
      host.attach((envelope) => seen.push(envelope), 'old', 0);
      await host.replayHistory((envelope) => seen.push(envelope), 'old');

      const text = textOf(seen);
      expect(text).toContain('昨天说的那件事');
      expect(text).toContain('我记得，接着说');
      expect(text).toContain('"at":1700000000000');
    });
  });

  it('内存里正跑着的会话不回放——补一份历史进去内容会翻倍', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedHistory(host, 'live');
      await host.createSession('live', 'w1');
      host.journalOf('live', 'run-1');
      host.emitFrame('live', {
        seq: 1,
        kind: 'event',
        event: { type: 'message.delta', channel: 'answer', text: '正在说' },
      } as never);

      const seen: unknown[] = [];
      await host.replayHistory((envelope) => seen.push(envelope), 'live');

      expect(textOf(seen)).not.toContain('昨天说的那件事');
    });
  });

  it('只发给发起 attach 的那个监听器——它不是一次新的运行', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedHistory(host, 'old2');

      const other: unknown[] = [];
      const stop = host.onEnvelope((envelope) => other.push(envelope));
      host.attach((envelope) => other.push(envelope), 'old2', 0);
      await host.replayHistory(() => undefined, 'old2');
      stop();

      expect(textOf(other)).not.toContain('昨天说的那件事');
    });
  });

  /**
   * **整条历史是一条信封，不是几百条。**
   *
   * 逐帧发的后果不在网络上，在客户端那一侧：每一帧各触发一次状态更新、各重画一次
   * 界面，于是用户重开应用时看到的是一段**被重演的历史**——任务列表在刷新、对话
   * 一行一行长出来、当初那次 `ask_user` 的卡片闪一下又收起来。实测一个装了十一条
   * 会话的工作区，开场推来两千零六十五条。
   *
   * 判据落在"发了几条信封"上：帧还是那些帧、顺序一个字不改，变的只是**投递的粒度**。
   */
  it('整条历史合成一条信封——逐帧发等于让客户端把历史重演一遍', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedHistory(host, 'batched');

      const seen: unknown[] = [];
      await host.replayHistory((envelope) => seen.push(envelope), 'batched');

      expect(seen).toHaveLength(1);
      const only = seen[0] as { type: string; frames: readonly unknown[]; replay?: boolean };
      expect(only.type).toBe('frames');
      expect(only.replay).toBe(true);
      // 一条只有三件事的会话也投影出好几帧；关键是它们装在同一条信封里。
      expect(only.frames.length).toBeGreaterThan(1);
      expect(textOf(seen)).toContain('昨天说的那件事');
    });
  });

  it('盘上没有这个会话时安安静静地不发——它不是错误', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);

      const seen: unknown[] = [];
      await expect(
        host.replayHistory((envelope) => seen.push(envelope), '从来没存在过'),
      ).resolves.toBeUndefined();
      expect(seen).toHaveLength(0);
    });
  });
});

/**
 * **接线**：上面那些只证明 `replayHistory` 自己是对的。它得真的被 attach 那一路调到，
 * 否则就是一个"有实现、有用例、零调用者"的方法——本仓库出过这种事。
 */
describe('agent 通道收到 attach', () => {
  const listeners: { close(): Promise<void> }[] = [];

  afterEach(async () => {
    await Promise.all(listeners.splice(0).map((one) => one.close().catch(() => undefined)));
  });

  it('顺带把历史投影发过去——这才是用户点开会话时真正走的那条路', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    const token = mintToken();
    const listening = await startListening({ host, token });
    listeners.push(listening);
    await openWorkspace(host);
    await seedHistory(host, 'old3');

    const text = await new Promise<string>((resolve, reject) => {
      const chunks: string[] = [];
      const ws = new WebSocket(`${listening.agentUrl}?token=${token}`);
      const timer = setTimeout(() => {
        // 收不到就是接线断了：`replayHistory` 单测全绿也照样一片空白。
        resolve(chunks.join(''));
      }, 2_000);
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('agent ws'));
      });
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'attach', sessionId: 'old3' }));
      });
      ws.addEventListener('message', (event) => {
        chunks.push(String(event.data));
        if (chunks.join('').includes('昨天说的那件事')) {
          clearTimeout(timer);
          ws.close();
          resolve(chunks.join(''));
        }
      });
    });

    host.dispose();
    expect(text).toContain('昨天说的那件事');
  });
});
