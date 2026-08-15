/**
 * 编解码一致性检查（tasks 2.1）。
 *
 * 这不是一组 `it(...)`，而是一个**可以对任意传输实现跑一遍的探针**。
 * 这样写有一个具体理由：它同时被用来证明两件相反的事——
 *
 *  1. 同进程传输与 stdio 传输**都通过**（`violations` 为空）；
 *  2. 一个刻意绕过编解码的实现**通不过**（`violations` 非空，且指名道姓）。
 *
 * 第 2 条是 tasks 2.1 的 Red：如果没有它，"同进程也走编解码"就只是一句自述，
 * 谁也不知道违反了会不会被发现。
 *
 * 四条探针各自对应一个**只有真编解码才做得到**的事实：
 *
 *  - `escape-hatch`：本端不认识的事件类型必须被归一化进逃生舱（`$unknown`），
 *    原载荷挂在 `payload` 上。直传对象做不到——它交付的还是原来那个 type。
 *  - `version-guard`：主版本不受支持的帧**根本不该被交付**，而应走解码失败通道。
 *    直传对象会把它照单送到渲染层。
 *  - `undefined-dropped`：`JSON.stringify` 会把值为 `undefined` 的字段整个丢掉。
 *    直传保留它，于是"这个可选字段到底会不会到达对端"在两条路径上答案不同——
 *    而这正是同进程掩盖跨进程问题的经典形态。
 *  - `no-shared-reference`：接收到的帧不能与发送的是同一个对象。共享引用意味着
 *    发送方之后改动它会**追溯性地**改变接收方看到的东西，而这在真链路上不可能发生。
 *    这一条**只在同进程可测**——跨进程本就没有共享引用可言，因此它是可选探针。
 */
import type { ClientFrame, ServerFrame } from '@topos/core/protocol';

import type { ClientTransport, ServerTransport } from '@/transport/types.js';

import { framesOf } from './frame-scripts.js';

export const CONFORMANCE_PROBES = [
  'escape-hatch',
  'version-guard',
  'undefined-dropped',
  'no-shared-reference',
] as const;
export type ConformanceProbe = (typeof CONFORMANCE_PROBES)[number];

/** 等若干拍，让异步交付跑完。同进程用微任务，管道用宏任务，取后者足够覆盖两者。 */
export async function settle(times = 3, ms = 2): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  }
}

export interface Capture {
  readonly frames: ServerFrame[];
  readonly failures: string[];
}

export function captureServerFrames(client: ClientTransport): Capture {
  const frames: ServerFrame[] = [];
  const failures: string[] = [];
  client.onServerFrame((frame) => frames.push(frame));
  client.onDecodeFailure((failure) => failures.push(failure.error.code));
  return { frames, failures };
}

/** 把探针帧发出去。跨进程时由子进程调用同一个函数——剧本只有一份。 */
export function sendProbeFrames(server: ServerTransport): readonly ServerFrame[] {
  const frames = framesOf('probes');
  for (const frame of frames) {
    server.send(frame);
  }
  return frames;
}

export interface EvaluateOptions {
  /** 发出去的那些帧的原始引用。**只有同进程给得出**，给了才检查引用共享。 */
  readonly sent?: readonly ServerFrame[];
}

/** 依据捕获结果判定违规项。空数组 = 这个传输确实走了完整编解码。 */
export function evaluateProbes(seen: Capture, options: EvaluateOptions = {}): ConformanceProbe[] {
  const violations: ConformanceProbe[] = [];

  const first = seen.frames.find((frame) => frame.seq === 1);
  if (
    first === undefined ||
    first.kind !== 'event' ||
    first.event.type !== '$unknown' ||
    first.event.unknownType !== 'plugin.custom'
  ) {
    violations.push('escape-hatch');
  }

  const second = seen.frames.find((frame) => frame.seq === 2);
  if (second !== undefined || !seen.failures.includes('unsupported-version')) {
    violations.push('version-guard');
  }

  const third = seen.frames.find((frame) => frame.seq === 3);
  if (third === undefined || (third.kind === 'event' && 'code' in third.event)) {
    violations.push('undefined-dropped');
  }

  const sentThird = options.sent?.find((frame) => frame.seq === 3);
  if (sentThird !== undefined && (third === undefined || third === sentThird)) {
    violations.push('no-shared-reference');
  }

  return violations;
}

/** 同进程的一站式跑法：发 → 等 → 判。 */
export async function codecViolations(target: {
  readonly client: ClientTransport;
  readonly server: ServerTransport;
}): Promise<ConformanceProbe[]> {
  const seen = captureServerFrames(target.client);
  const sent = sendProbeFrames(target.server);
  await settle();
  return evaluateProbes(seen, { sent });
}

/** 客户端 → 服务端方向也要走同一条编解码路径。返回 `true` 表示**有违规**。 */
export async function clientDirectionViolations(target: {
  readonly client: ClientTransport;
  readonly server: ServerTransport;
}): Promise<boolean> {
  const received: ClientFrame[] = [];
  target.server.onClientFrame((frame) => received.push(frame));
  const reply = {
    v: 1,
    runId: 'probe',
    ts: 1_700_000_000_000,
    seq: 1,
    kind: 'reply',
    id: 'req-1',
    payload: { type: 'permission', decision: 'allowed-once', reason: undefined },
  } as unknown as ClientFrame;
  target.client.send(reply);
  await settle();
  const got = received[0];
  if (got === undefined || got.kind !== 'reply') {
    return true;
  }
  // 同一个对象送达 = 没走编解码；`reason: undefined` 还在 = 没走 JSON。
  return got === reply || 'reason' in got.payload;
}
