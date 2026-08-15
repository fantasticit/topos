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
