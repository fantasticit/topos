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
 *  1. 跨进程续写时只回放接管前的日志前缀，本进程的内存帧作为后缀另行补齐；
 *  2. 回放只发给**发起 attach 的那个监听器**，不广播、不记进已发序号表——
 *     它不是一次新的运行，别人不该收到。
 */
import { openSessionLog } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { startListening } from '@/listen.js';
import { userTurnFrame } from '@/session-frames.js';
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

  it('跨进程续写的会话先发旧日志、再发本进程帧', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    const token = mintToken();
    const listening = await startListening({ host, token });
    listeners.push(listening);
    await openWorkspace(host);
    await seedHistory(host, 'continued-wire');
    host.sessions.create('continued-wire', 'w1');
    host.sessions.setHistoryBoundary('continued-wire', 3);
    host.emitFrame('continued-wire', userTurnFrame('今天接着说', 1_700_000_100_000));

    const text = await new Promise<string>((resolve, reject) => {
      const chunks: string[] = [];
      const ws = new WebSocket(`${listening.agentUrl}?token=${token}`);
      const timer = setTimeout(() => resolve(chunks.join('')), 2_000);
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('agent ws'));
      });
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'attach', sessionId: 'continued-wire' }));
      });
      ws.addEventListener('message', (event) => {
        chunks.push(String(event.data));
        const joined = chunks.join('');
        if (joined.includes('昨天说的那件事') && joined.includes('今天接着说')) {
          clearTimeout(timer);
          ws.close();
          resolve(joined);
        }
      });
    });

    host.dispose();
    expect(text.indexOf('昨天说的那件事')).toBeLessThan(text.indexOf('今天接着说'));
  });
});

/**
 * **补发内存帧那条路也得一次交完。**
 *
 * 上面那一档修的是"内存里一帧都没有"时读盘投影的那条路。而 `attach` 还有另一条：
 * 会话正跑着（或本进程里跑过），内存帧表里攒着一批，补给刚连上来的监听器。那一条
 * 从前是逐帧发的。
 *
 * **它不是理论上的**：`useSessionAttach` 永远从第 0 号帧起订，所以只要 sidecar 活着
 * 而 agent 连接换了一条——刷新 webview、socket 抖动重连、壳重启界面而不重启后台
 * 服务——当前这条会话的整份内存帧就照旧一帧一条信封推过来，用户报的「历史一直在
 * 回放」原样回来，只是从整个工作区缩到了一条会话。
 *
 * **这批帧不打回放标记**：它们是本进程里真实发生过的帧，不是投影出来的。粒度变了，
 * 每一帧走的仍是同一个分支。
 */
describe('attach 补发内存里攒着的帧', () => {
  it('一条信封交完，不是一帧一条', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('live2', 'w1');
      host.journalOf('live2', 'run-1');
      for (const seq of [1, 2, 3]) {
        host.emitFrame('live2', {
          seq,
          kind: 'event',
          event: { type: 'message.delta', channel: 'answer', text: `第${String(seq)}段` },
        } as never);
      }

      const seen: unknown[] = [];
      host.attach((envelope) => seen.push(envelope), 'live2', 0);

      const frameEnvelopes = seen.filter(
        (one) =>
          (one as { type: string }).type === 'frames' || (one as { type: string }).type === 'frame',
      );
      expect(frameEnvelopes).toHaveLength(1);
      const only = frameEnvelopes[0] as {
        type: string;
        frames: readonly unknown[];
        replay?: boolean;
      };
      expect(only.type).toBe('frames');
      expect(only.frames).toHaveLength(3);
      // **不打回放标记**：这些帧是真实发生过的，不是投影出来的。
      expect(only.replay).toBeUndefined();
      expect(textOf(seen)).toContain('第2段');
    });
  });

  it('没有帧可补时一条信封都不发——空信封只会让客户端白折一次', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('empty2', 'w1');

      const seen: unknown[] = [];
      host.attach((envelope) => seen.push(envelope), 'empty2', 0);

      expect(seen.filter((one) => (one as { type: string }).type === 'frames')).toHaveLength(0);
    });
  });
});
