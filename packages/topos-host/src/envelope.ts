import {
  decodeClientFrame,
  decodeServerFrame,
  encodeFrame,
  wireFrameOf,
} from '@topos/core/protocol';

import type { ToposHost } from './host.js';
import { closeSteering, steerableOf } from './run-steer.js';
import type { SessionRecord } from './session-table.js';
import type { AgentEnvelope, SessionPhase } from './types.js';

export function broadcastEnvelope(
  listeners: Iterable<(envelope: AgentEnvelope) => void>,
  envelope: AgentEnvelope,
  attached?: ReadonlyMap<(envelope: AgentEnvelope) => void, ReadonlySet<string>>,
  exceptSubscribersTo?: string,
): void {
  for (const listener of listeners) {
    if (exceptSubscribersTo === undefined || !attached?.get(listener)?.has(exceptSubscribersTo)) {
      deliverEnvelope(listener, envelope);
    }
  }
}

/** 相位广播给所有客户端，用户原文只发送给会话订阅者。 */
export function publishStatus(
  host: ToposHost,
  sessionId: string,
  phase: SessionPhase,
  reason?: string,
  stopped?: boolean,
  failedUserFrameId?: string,
  failedInputText?: string,
): void {
  host.sessions.setPhase(sessionId, phase);
  const record = host.sessions.require(sessionId);
  const status = {
    ...statusEnvelope(sessionId, phase, reason, stopped, failedUserFrameId),
    statusRevision: record.statusRevision,
    ...(steerableOf(host, sessionId, phase) ? { steerable: true as const } : {}),
  };
  const scoped = failedInputText === undefined ? status : { ...status, failedInputText };
  record.lastStatus = scoped;
  host.broadcast(status, scoped === status ? undefined : status.sessionId);
  if (scoped !== status) {
    host.deliverScoped(status.sessionId, scoped);
  }
  // 离开在飞档：这一轮的插话登记作废，没取走的改成普通排队（先于收尾放行队列）。
  closeSteering(host, sessionId, phase);
}

/** 向已订阅会话的 listener 逐一投递，并只返回真正接受成功的目标。 */
export function deliverScopedEnvelope(
  listeners: Iterable<(envelope: AgentEnvelope) => void>,
  attached: ReadonlyMap<(envelope: AgentEnvelope) => void, ReadonlySet<string>>,
  sessionId: string,
  envelope: AgentEnvelope,
  accepts: (target: (envelope: AgentEnvelope) => void) => boolean = () => true,
): readonly ((envelope: AgentEnvelope) => void)[] {
  const delivered: ((envelope: AgentEnvelope) => void)[] = [];
  for (const listener of listeners) {
    if (
      attached.get(listener)?.has(sessionId) === true &&
      accepts(listener) &&
      deliverEnvelope(listener, envelope)
    ) {
      delivered.push(listener);
    }
  }
  return delivered;
}

export function parseEnvelope(raw: unknown): AgentEnvelope {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('信封必须是对象。');
  }
  const body = raw as Record<string, unknown>;
  if (body.type === 'attach' && typeof body.sessionId === 'string') {
    return typeof body.fromSeq === 'number'
      ? { type: 'attach', sessionId: body.sessionId, fromSeq: body.fromSeq }
      : { type: 'attach', sessionId: body.sessionId };
  }
  if (body.type === 'detach' && typeof body.sessionId === 'string') {
    return { type: 'detach', sessionId: body.sessionId };
  }
  if (body.type === 'frame' && typeof body.sessionId === 'string') {
    return { type: 'frame', sessionId: body.sessionId, frame: body.frame };
  }
  if (body.type === 'status' && typeof body.sessionId === 'string') {
    return {
      type: 'status',
      sessionId: body.sessionId,
      phase: body.phase as SessionPhase,
      ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
      ...(body.stopped === true ? { stopped: true } : {}),
      ...(typeof body.failedUserFrameId === 'string'
        ? { failedUserFrameId: body.failedUserFrameId }
        : {}),
    };
  }
  throw new Error('无法识别的 agent 信封。');
}

/**
 * 把一个信封编码成一行 JSON。
 *
 * **它也要过 {@link wireEnvelope}**，尽管今天生产代码里一个调用者都没有（agent 通道
 * 自己 `JSON.stringify`，见 `listen.ts`）。理由不是"以防万一"：这个函数是**导出的**，
 * 名字就叫「编码信封」，下一个要在别处发信封的人第一反应就是伸手拿它——那时逃生舱
 * 那条缺陷会原样回来，而守着出口的那份用例（`wire-escape-hatch.test.ts`）一条都不会
 * 红，因为它守的是 `deliverEnvelope` 那条路。
 *
 * 一个不过滤的编码函数摆在这里，就是给同一个坑留的第二个入口。
 */
export function encodeEnvelope(envelope: AgentEnvelope): string {
  return JSON.stringify(wireEnvelope(envelope));
}

export function decodeInnerClientFrame(frame: unknown): ReturnType<typeof decodeClientFrame> {
  const line = typeof frame === 'string' ? frame : JSON.stringify(frame);
  return decodeClientFrame(line);
}

export function decodeInnerServerFrame(frame: unknown): ReturnType<typeof decodeServerFrame> {
  const line = typeof frame === 'string' ? frame : JSON.stringify(frame);
  return decodeServerFrame(line);
}

export function encodeInnerFrame(frame: Parameters<typeof encodeFrame>[0]): string {
  return encodeFrame(frame);
}

export function statusEnvelope(
  sessionId: string,
  phase: SessionPhase,
  reason?: string,
  stopped?: boolean,
  failedUserFrameId?: string,
): Extract<AgentEnvelope, { type: 'status' }> {
  return {
    type: 'status',
    sessionId,
    phase,
    ...(reason === undefined ? {} : { reason }),
    ...(stopped === true ? { stopped: true } : {}),
    ...(failedUserFrameId === undefined ? {} : { failedUserFrameId }),
  };
}

export function sessionStatusSnapshot(session: SessionRecord): ReturnType<typeof statusEnvelope> {
  return (
    session.lastStatus ?? {
      ...statusEnvelope(session.sessionId, session.phase),
      statusRevision: session.statusRevision,
    }
  );
}

export function frameEnvelope(sessionId: string, frame: unknown): AgentEnvelope {
  return { type: 'frame', sessionId, frame };
}

/**
 * 把一个信封交给一个监听器，**它抛错也不许往外冒**。
 *
 * 监听器是客户端那一侧的代码（渲染、转发、日志）。它抛出会顺着广播循环冒回
 * `events` 回调、再冒回 core，最终变成一个无人处理的 rejection——Node 22 对此
 * 的默认反应是退出进程。**一个客户端的渲染出岔子，把整个 sidecar 连同其余
 * 所有会话一起带走**，这个代价和起因完全不成比例。
 *
 * 也不许无声无息：`stderr` 是这个进程唯一的痕迹，吞掉不留印等于让这类问题
 * 永远查不出来。
 *
 * **它一个实例字段都不读**，因此住在这里而不是 `ToposHost` 上：那个文件顶在
 * 有效行上限上，而一个不碰 `this` 的方法留在类里，只是让上限来得更早一点。
 */
export function deliverEnvelope(
  listener: (envelope: AgentEnvelope) => void,
  envelope: AgentEnvelope,
): boolean {
  try {
    listener(wireEnvelope(envelope));
    return true;
  } catch (error: unknown) {
    process.stderr.write(`[topos-host] 监听器抛错：${String(error)}\n`);
    return false;
  }
}

/**
 * 交出去之前把帧换成**线上形状**（`wireFrameOf`）。
 *
 * ## 为什么落在这里
 *
 * 这是本进程**唯一**的信封出口：广播、`attach` 补发、历史回放三条路都经过它。而
 * `toWireFrame` 那一步此前只长在 `encodeFrame` 里，桌面这条路一次都没走到——信封是
 * 整个交给 `JSON.stringify` 的（`encodeEnvelope`，以及 `listen.ts` 的 agent 通道），
 * 帧只是它里面的一个字段。
 *
 * 后果不是"少一层规范化"：插件用 `extensionDisplayEvent` 造的事件带着
 * `type: '$unknown'` 上线，对端不认识它于是**又包一层**，真正的类型与那份呈现描述
 * 被埋进内层 payload。用户看到的是「⚠ $unknown $unknown」，而 `PresentationCard`
 * 在桌面端从来没有生效过——所有扩展卡片最终都只剩这两个词。
 *
 * ## 为什么不是在 `emitFrame` 里做
 *
 * 那样内存帧表里存的仍是逃生舱形态，`attach` 补发时得再想着换一次——而"另一处也要
 * 记得做"正是这个缺陷的成因。放在唯一出口上，新加一条投递路径不必知道这件事。
 *
 * ## 装帧的信封有两种，两种都得换
 *
 * `frames` 装的是一批帧（历史投影与 `attach` 补发内存帧两个生产者都发它）。只认 `frame` 的话，
 * 上面那条缺陷会从**翻看历史**这条路原样回来——而它出现时同样只剩两个 `$unknown`。
 */
function wireEnvelope(envelope: AgentEnvelope): AgentEnvelope {
  if (envelope.type === 'frames') {
    const wire = envelope.frames.map((frame) => wireFrameOf(frame));
    return wire.every((frame, index) => frame === envelope.frames[index])
      ? envelope
      : { ...envelope, frames: wire };
  }
  if (envelope.type !== 'frame') {
    return envelope;
  }
  const wire = wireFrameOf(envelope.frame);
  return wire === envelope.frame ? envelope : { ...envelope, frame: wire };
}
