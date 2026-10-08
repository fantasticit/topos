/**
 * 编解码管道两个方向的对称性，以及关闭时的收尾。
 *
 * 服务端方向单独测，是因为它在日常使用里跑得少（客户端帧只在审批与中止时出现），
 * 而"跑得少"恰恰意味着它的 bug 会一直躺到某次线上审批才发作。
 */
import { describe, expect, it } from 'vitest';
import { createServerJournal } from '@topos/core/protocol';
import type { ClientFrame, ServerFrame } from '@topos/core/protocol';

import { createInProcessTransportPair } from '@/transport/inproc.js';
import type { WireCloseReason } from '@/transport/types.js';

async function tick(times = 3): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1);
    });
  }
}

describe('服务端方向', () => {
  it('结构损坏的客户端帧走解码失败通道，不被当成合法应答', async () => {
    const pair = createInProcessTransportPair();
    const codes: string[] = [];
    const frames: ClientFrame[] = [];
    pair.server.onDecodeFailure((failure) => codes.push(failure.error.code));
    pair.server.onClientFrame((frame) => frames.push(frame));

    // 应答载荷的 type 不是协议已知的两类之一：串台的应答比没有审批更危险，
    // 因此这里必须是拒收而不是逃生舱。
    pair.client.send({
      v: 2,
      runId: 'r1',
      seq: 1,
      ts: 1,
      kind: 'reply',
      id: 'req-1',
      payload: { type: 'whatever', decision: 'allowed-once' },
    } as unknown as ClientFrame);
    await tick();

    expect(codes).toEqual(['invalid-field']);
    expect(frames).toEqual([]);
  });

  it('方向搞反的帧被拒收：服务端不接受服务端帧', async () => {
    const pair = createInProcessTransportPair();
    const codes: string[] = [];
    pair.server.onDecodeFailure((failure) => codes.push(failure.error.code));

    const journal = createServerJournal({ runId: 'r1', now: () => 1 });
    pair.client.send(journal.event({ type: 'run.started', runId: 'r1' }) as unknown as ClientFrame);
    await tick();

    expect(codes).toEqual(['wrong-direction']);
  });

  it('服务端也能观察到链路关闭', async () => {
    const pair = createInProcessTransportPair();
    const reasons: WireCloseReason[] = [];
    pair.server.onClose((reason) => reasons.push(reason));

    await pair.client.close();
    await tick();

    // 客户端合上自己那根线 = 服务端读不到新行了，缘由是"对端已关闭"。
    expect(reasons).toEqual([{ origin: 'remote', detail: '对端已关闭同进程传输' }]);
  });

  it('关闭之后排在队列里的行不再交付', async () => {
    const tasks: (() => void)[] = [];
    const pair = createInProcessTransportPair({ schedule: (task) => tasks.push(task) });
    const received: ServerFrame[] = [];
    pair.client.onServerFrame((frame) => received.push(frame));
    const journal = createServerJournal({ runId: 'r1', now: () => 1 });

    pair.server.send(journal.event({ type: 'run.started', runId: 'r1' }));
    pair.server.send(journal.event({ type: 'notice', level: 'info', message: '二' }));
    // 排干之前关掉：已入队但尚未交付的行不该在关闭之后还冒出来。
    await pair.client.close();
    tasks.splice(0).forEach((task) => task());

    expect(received).toEqual([]);
  });

  it('退订之后不再收到帧', async () => {
    const pair = createInProcessTransportPair();
    const received: number[] = [];
    const off = pair.client.onServerFrame((frame) => received.push(frame.seq));
    const journal = createServerJournal({ runId: 'r1', now: () => 1 });

    pair.server.send(journal.event({ type: 'run.started', runId: 'r1' }));
    await tick();
    off();
    pair.server.send(journal.event({ type: 'notice', level: 'info', message: '二' }));
    await tick();

    expect(received).toEqual([1]);
  });

  it('两个方向的 seq 各自成一路，互不干扰', async () => {
    const pair = createInProcessTransportPair();
    const serverSeqs: number[] = [];
    const clientSeqs: number[] = [];
    pair.client.onServerFrame((frame) => serverSeqs.push(frame.seq));
    pair.server.onClientFrame((frame) => clientSeqs.push(frame.seq));
    const journal = createServerJournal({ runId: 'r1', now: () => 1 });

    pair.server.send(journal.event({ type: 'run.started', runId: 'r1' }));
    pair.client.send({
      v: 2,
      runId: 'r1',
      seq: 1,
      ts: 1,
      kind: 'reply',
      id: 'req-1',
      payload: { type: 'input', outcome: 'answered', value: '好' },
    });
    await tick();

    expect([serverSeqs, clientSeqs]).toEqual([[1], [1]]);
  });
});
