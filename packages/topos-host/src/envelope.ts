import { decodeClientFrame, decodeServerFrame, encodeFrame } from '@topos/core/protocol';

import type { AgentEnvelope, SessionPhase } from './types.js';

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
    };
  }
  throw new Error('无法识别的 agent 信封。');
}

export function encodeEnvelope(envelope: AgentEnvelope): string {
  return JSON.stringify(envelope);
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
): AgentEnvelope {
  return reason === undefined
    ? { type: 'status', sessionId, phase }
    : { type: 'status', sessionId, phase, reason };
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
): void {
  try {
    listener(envelope);
  } catch (error: unknown) {
    process.stderr.write(`[topos-host] 监听器抛错：${String(error)}\n`);
  }
}
