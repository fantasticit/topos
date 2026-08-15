/**
 * 服务端侧：把一次运行讲成协议帧（tasks 5.1，design D1）。
 *
 * 三条不变量写死在 `serve.ts` 里，本文件逐条守它们——因为三条各自的破法都不会
 * 报错，只会**挂住**：
 *
 *  1. **终态必定到达，且恰好到达一次。** 少发一条，客户端永远等下去；
 *     多发一条，客户端的冻结判据被触发两次。
 *  2. **中止是一个帧，不是一个信号量。** 它走的路径与远程传输完全一致。
 *  3. **等应答的那个 Promise 一定会落定。** 运行被中止时按「已取消」落定，
 *     而不是「不可用」——通道是有的，是这次运行没了。
 *
 * 帧走同进程传输，因而**仍然经过完整编解码**：只在直传下成立的东西在这里会露馅。
 */
import { describe, expect, it } from 'vitest';
import { createClientFrames } from '@topos/core/protocol';
import type { AgentRequest, ReplyPayload, ServerFrame } from '@topos/core/protocol';

import { serveRun } from '@/commands/serve.js';
import type { RunBody, RunChannel, RunOutcomeFacts } from '@/commands/serve.js';
import { createInProcessTransportPair } from '@/transport/inproc.js';
import type { TransportPair } from '@/transport/types.js';

const RUN_ID = 'run-serve';
const FIXED_TS = 1_700_000_000_000;

const USAGE = {
  inputTokens: 1,
  outputTokens: 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 1,
  wallMs: 3,
};

const PERMISSION: AgentRequest = {
  type: 'permission',
  violation: { kind: 'path.outside', path: '/etc/hosts', workspaceRoot: '/ws', access: 'write' },
  toolName: 'Bash',
};

interface Harness {
  readonly pair: TransportPair;
  readonly frames: ServerFrame[];
  readonly client: ReturnType<typeof createClientFrames>;
}

function harness(): Harness {
  const pair = createInProcessTransportPair();
  const frames: ServerFrame[] = [];
  pair.client.onServerFrame((frame) => frames.push(frame));
  return { pair, frames, client: createClientFrames({ runId: RUN_ID, now: () => FIXED_TS }) };
}

function serve(h: Harness, body: RunBody): Promise<RunOutcomeFacts> {
  return serveRun({ server: h.pair.server, runId: RUN_ID, now: () => FIXED_TS, body });
}

const terminals = (frames: readonly ServerFrame[]): readonly ServerFrame[] =>
  frames.filter((frame) => frame.kind === 'event' && frame.event.type === 'run.finished');

const requests = (frames: readonly ServerFrame[]): readonly ServerFrame[] =>
  frames.filter((frame) => frame.kind === 'request');

describe('终态恰好一次', () => {
  it('运行体不发终态时由本模块合成一条', async () => {
    const h = harness();
    await serve(h, async () => ({ status: 'ok', usage: USAGE }));

    expect(terminals(h.frames).length).toBe(1);
  });

  it('运行体自己发过就不补发——多发一条会让客户端冻结两次', async () => {
    const h = harness();
    await serve(h, async (channel: RunChannel) => {
      channel.emit({ type: 'run.finished', status: 'ok', usage: USAGE });
      return { status: 'ok', usage: USAGE };
    });

    expect(terminals(h.frames).length).toBe(1);
  });

  it('运行体抛异常也有终态，且**保留下层给出的码**', async () => {
    const h = harness();
    const facts = await serve(h, async () => {
      throw Object.assign(new Error('炸了'), { code: 'SANDBOX_UNAVAILABLE' });
    });

    expect([facts.status, facts.error?.code]).toEqual(['error', 'SANDBOX_UNAVAILABLE']);
    expect(terminals(h.frames).length).toBe(1);
  });

  it('没有码时归到本模块的分类，而不是留空', async () => {
    const h = harness();
    const facts = await serve(h, async () => {
      throw new Error('说不清哪儿错了');
    });

    expect(facts.error?.code).toBe('RUN_BODY_FAILED');
  });

  it('抛出去的不是 Error 也照样有终态', async () => {
    const h = harness();
    const facts = await serve(h, async () => {
      throw '一根字符串';
    });

    expect([facts.status, facts.error?.message]).toEqual(['error', '一根字符串']);
  });
});

describe('中止是一个帧', () => {
  it('客户端发 interrupt，运行体经 signal 感知到', async () => {
    const h = harness();
    let aborted = false;
    await serve(h, async (channel: RunChannel) => {
      const seen = new Promise<void>((resolve) => {
        channel.signal.addEventListener('abort', () => {
          aborted = true;
          resolve();
        });
      });
      h.pair.client.send(h.client.interrupt('用户按了 Ctrl-C'));
      await seen;
      return { status: 'interrupted', usage: USAGE };
    });

    expect(aborted).toBe(true);
  });

  it('在等的请求按「已取消」落定——通道是有的，是这次运行没了', async () => {
    const h = harness();
    let reply: ReplyPayload | undefined;
    await serve(h, async (channel: RunChannel) => {
      const pending = channel.ask(PERMISSION);
      h.pair.client.send(h.client.interrupt());
      reply = await pending;
      return { status: 'interrupted', usage: USAGE };
    });

    // 「不可用」说的是没有通道，这里不是——把两者合并，调用方就无从选择重试。
    expect(reply).toEqual({ type: 'permission', decision: 'cancelled' });
  });

  it('已经中止之后再问，立刻按取消落定而不是挂住', async () => {
    const h = harness();
    let reply: ReplyPayload | undefined;
    await serve(h, async (channel: RunChannel) => {
      h.pair.client.send(h.client.interrupt());
      await Promise.resolve();
      reply = await channel.ask({ type: 'input', prompt: '还问吗' });
      return { status: 'interrupted', usage: USAGE };
    });

    expect(reply).toEqual({ type: 'input', outcome: 'cancelled' });
  });

  it('运行体在中止后抛异常，报的是「被中止」而不是「出错」', async () => {
    const h = harness();
    const facts = await serve(h, async (channel: RunChannel) => {
      h.pair.client.send(h.client.interrupt());
      await new Promise<void>((resolve) => {
        channel.signal.addEventListener('abort', () => resolve());
      });
      throw new Error('被打断时顺手抛的');
    });

    expect(facts.status).toBe('interrupted');
  });

  it('收尾时把还在等的请求全部落定——留一个悬着，进程就退不出去', async () => {
    const h = harness();
    let settled = false;
    const pendingRef: { promise?: Promise<ReplyPayload> } = {};
    await serve(h, async (channel: RunChannel) => {
      pendingRef.promise = channel.ask(PERMISSION).then((payload) => {
        settled = true;
        return payload;
      });
      return { status: 'ok', usage: USAGE };
    });
    await pendingRef.promise;

    expect(settled).toBe(true);
  });
});

describe('应答与续传', () => {
  it('应答帧按 id 认领，答复原样交回运行体', async () => {
    const h = harness();
    h.pair.client.onServerFrame((frame) => {
      if (frame.kind === 'request') {
        h.pair.client.send(h.client.reply(frame.id, { type: 'permission', decision: 'rejected' }));
      }
    });
    let reply: ReplyPayload | undefined;
    await serve(h, async (channel: RunChannel) => {
      reply = await channel.ask(PERMISSION);
      return { status: 'ok', usage: USAGE };
    });

    expect(reply).toEqual({ type: 'permission', decision: 'rejected' });
  });

  it('每个请求有自己的 id，两个并发请求不会互相认领', async () => {
    const h = harness();
    const answered: string[] = [];
    h.pair.client.onServerFrame((frame) => {
      if (frame.kind === 'request') {
        answered.push(frame.id);
        h.pair.client.send(h.client.reply(frame.id, { type: 'input', outcome: 'cancelled' }));
      }
    });
    await serve(h, async (channel: RunChannel) => {
      await Promise.all([
        channel.ask({ type: 'input', prompt: '第一问' }),
        channel.ask({ type: 'input', prompt: '第二问' }),
      ]);
      return { status: 'ok', usage: USAGE };
    });

    expect(new Set(answered).size).toBe(2);
    expect(requests(h.frames).length).toBe(2);
  });

  it('续传只补发大于游标的帧，**绝不重放已发过的**', async () => {
    const h = harness();
    await serve(h, async (channel: RunChannel) => {
      channel.emit({ type: 'notice', level: 'info', message: '第一条' });
      channel.emit({ type: 'notice', level: 'info', message: '第二条' });
      h.pair.client.send(h.client.resume(1));
      await Promise.resolve();
      return { status: 'ok', usage: USAGE };
    });

    // 第 1 条只该到达一次（已呈现，重放会让界面出现重影），第 2 条到达两次（原发 + 补发）。
    const arrivals = (seq: number): number => h.frames.filter((frame) => frame.seq === seq).length;
    expect([arrivals(1), arrivals(2)]).toEqual([1, 2]);
  });

  it('游标超出已发范围时不补发任何东西，也不报错', async () => {
    const h = harness();
    await serve(h, async (channel: RunChannel) => {
      channel.emit({ type: 'notice', level: 'info', message: '只有一条' });
      const before = h.frames.length;
      h.pair.client.send(h.client.resume(999));
      await Promise.resolve();
      // 补发不该凭空造帧：一个越界的游标是客户端的问题，不是重发的理由。
      expect(h.frames.length).toBe(before);
      return { status: 'ok', usage: USAGE };
    });

    expect(terminals(h.frames).length).toBe(1);
  });
});
