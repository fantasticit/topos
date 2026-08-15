/**
 * 同进程传输（tasks 2.1 Red / 2.2 Green）。
 *
 * 本文件的重心不是"能收到帧"，而是**收到的帧确实经过了编解码**。
 * 为此这里同时构造了一个刻意绕过编解码的传输，并断言一致性探针把它抓出来——
 * 没有这半边，"同进程也走编解码"这条约束就没有任何东西在守。
 */
import { describe, expect, it } from 'vitest';
import { PROTOCOL_MAJOR_VERSION, createServerJournal } from '@topos/core/protocol';
import type { ClientFrame, ServerFrame } from '@topos/core/protocol';

import { createEmitter, createLatch } from '@/transport/emitter.js';
import { createInProcessTransportPair } from '@/transport/inproc.js';
import type {
  ClientTransport,
  ServerTransport,
  Unsubscribe,
  WireCloseReason,
} from '@/transport/types.js';

import { clientDirectionViolations, codecViolations } from './codec-conformance.js';

/**
 * **反面教材**：直接把帧对象交给对端，不经编码。
 *
 * 它是最自然的写法——同一个进程里，何必把对象序列化再解回来？
 * 一致性探针存在的意义就是回答这个问题：不这么做，命令行验证的只是
 * 自己的函数调用约定，协议里真正会出问题的地方一个都碰不到。
 */
function createBypassingPair(): { client: ClientTransport; server: ServerTransport } {
  const toClient = createEmitter<ServerFrame>();
  const toServer = createEmitter<ClientFrame>();
  const closing = createLatch<WireCloseReason>();
  const base = {
    onDecodeFailure: (): Unsubscribe => () => undefined,
    onClose: (listener: (reason: WireCloseReason) => void): Unsubscribe => closing.add(listener),
    closed: false,
    close: async (): Promise<void> => {
      closing.settle({ origin: 'local' });
    },
  };
  return {
    client: {
      ...base,
      send: (frame: ClientFrame) => queueMicrotask(() => toServer.emit(frame)),
      onServerFrame: (listener) => toClient.add(listener),
    },
    server: {
      ...base,
      send: (frame: ServerFrame) => queueMicrotask(() => toClient.emit(frame)),
      onClientFrame: (listener) => toServer.add(listener),
    },
  };
}

async function tick(times = 3): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1);
    });
  }
}

describe('同进程传输必须走完整编解码', () => {
  it('绕过编解码的实现会被一致性探针全数抓出（tasks 2.1 Red）', async () => {
    const bypass = createBypassingPair();
    const violations = await codecViolations(bypass);
    // 四条探针一条不落：这正是"直传对象"与"真编解码"的全部差别。
    expect([...violations].sort()).toEqual([
      'escape-hatch',
      'no-shared-reference',
      'undefined-dropped',
      'version-guard',
    ]);
  });

  it('绕过编解码的实现在客户端方向同样露馅', async () => {
    expect(await clientDirectionViolations(createBypassingPair())).toBe(true);
  });

  it('同进程传输通过全部探针（tasks 2.2 Green）', async () => {
    const violations = await codecViolations(createInProcessTransportPair());
    expect(violations).toEqual([]);
  });

  it('同进程传输在客户端方向也走编解码', async () => {
    expect(await clientDirectionViolations(createInProcessTransportPair())).toBe(false);
  });
});

describe('同进程传输的链路语义', () => {
  it('帧按发送顺序到达，且 seq 与 journal 分配的一致', async () => {
    const pair = createInProcessTransportPair();
    const received: number[] = [];
    pair.client.onServerFrame((frame) => received.push(frame.seq));

    const journal = createServerJournal({ runId: 'r1', now: () => 1_700_000_000_000 });
    pair.server.send(journal.event({ type: 'run.started', runId: 'r1', sessionId: 's1' }));
    pair.server.send(journal.event({ type: 'message.delta', channel: 'answer', text: '一' }));
    pair.server.send(journal.event({ type: 'message.delta', channel: 'answer', text: '二' }));
    await tick();

    expect(received).toEqual([1, 2, 3]);
  });

  it('交付是异步的：发送之后的同一拍里，对端还没收到', () => {
    const pair = createInProcessTransportPair();
    const received: ServerFrame[] = [];
    pair.client.onServerFrame((frame) => received.push(frame));
    const journal = createServerJournal({ runId: 'r1' });

    pair.server.send(journal.event({ type: 'run.started', runId: 'r1' }));

    // 同步交付会让"发帧"与"处理帧"共用调用栈，顺序依赖 bug 就此被掩盖到换真管道那天。
    expect(received).toEqual([]);
  });

  it('文本增量原样过一遍 JSON 也不失真（含换行、引号与非 ASCII）', async () => {
    const pair = createInProcessTransportPair();
    const texts: string[] = [];
    pair.client.onServerFrame((frame) => {
      if (frame.kind === 'event' && frame.event.type === 'message.delta') {
        texts.push(frame.event.text);
      }
    });
    const journal = createServerJournal({ runId: 'r1' });
    const tricky = '第一行\n第二行\t"引号" \\反斜杠\\ 🎯';
    pair.server.send(journal.event({ type: 'message.delta', channel: 'answer', text: tricky }));
    await tick();

    expect(texts).toEqual([tricky]);
  });

  it('本端关闭后不再交付新帧，且关闭事件可被迟到的订阅者收到', async () => {
    const pair = createInProcessTransportPair();
    const received: ServerFrame[] = [];
    pair.client.onServerFrame((frame) => received.push(frame));
    const journal = createServerJournal({ runId: 'r1' });

    await pair.client.close();
    pair.server.send(journal.event({ type: 'run.started', runId: 'r1' }));
    await tick();

    const reasons: WireCloseReason[] = [];
    pair.client.onClose((reason) => reasons.push(reason));

    expect(received).toEqual([]);
    expect(reasons).toEqual([{ origin: 'local' }]);
  });

  it('关闭后发送被静默丢弃，而不是抛异常打断调用方', () => {
    const pair = createInProcessTransportPair();
    const journal = createServerJournal({ runId: 'r1' });
    void pair.server.close();

    expect(() =>
      pair.server.send(journal.event({ type: 'run.started', runId: 'r1' })),
    ).not.toThrow();
    expect(pair.server.closed).toBe(true);
  });

  it('结构损坏的帧走解码失败通道，不被静默吞掉', async () => {
    const pair = createInProcessTransportPair();
    const codes: string[] = [];
    const frames: ServerFrame[] = [];
    pair.client.onDecodeFailure((failure) => codes.push(failure.error.code));
    pair.client.onServerFrame((frame) => frames.push(frame));

    // seq 不是整数：帧本身残缺，与"类型不认识"是两回事，不该走逃生舱。
    pair.server.send({
      v: PROTOCOL_MAJOR_VERSION,
      runId: 'r1',
      seq: 'first',
      ts: 1,
      kind: 'event',
      event: { type: 'run.started', runId: 'r1' },
    } as unknown as ServerFrame);
    await tick();

    expect(codes).toEqual(['invalid-field']);
    expect(frames).toEqual([]);
  });

  it('调度器可注入：换成手动推进的队列后，交付时机完全确定', () => {
    const tasks: (() => void)[] = [];
    const pair = createInProcessTransportPair({ schedule: (task) => tasks.push(task) });
    const received: ServerFrame[] = [];
    pair.client.onServerFrame((frame) => received.push(frame));
    const journal = createServerJournal({ runId: 'r1' });

    pair.server.send(journal.event({ type: 'run.started', runId: 'r1' }));
    expect(received).toEqual([]);

    tasks.splice(0).forEach((task) => task());
    expect(received.map((frame) => frame.seq)).toEqual([1]);
  });
});
