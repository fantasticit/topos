import { describe, expect, it } from 'vitest';

import type { ClientFrame, Frame, ServerFrame } from '@/protocol/frames';
import {
  CLIENT_FRAME_KINDS,
  SERVER_FRAME_KINDS,
  isClientFrame,
  isClientFrameKind,
  isEventFrame,
  isInterruptFrame,
  isReplyFrame,
  isRequestFrame,
  isResumeFrame,
  isServerFrame,
  isServerFrameKind,
} from '@/protocol/frames';
import { PROTOCOL_VERSION } from '@/protocol/version';

const head = { v: PROTOCOL_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

const eventFrame: ServerFrame = {
  ...head,
  kind: 'event',
  event: { type: 'run.started', runId: 'run-1' },
};
const requestFrame: ServerFrame = {
  ...head,
  kind: 'request',
  id: 'req-1',
  request: { type: 'input', prompt: '继续？' },
};
const replyFrame: ClientFrame = {
  ...head,
  kind: 'reply',
  id: 'req-1',
  payload: { type: 'input', outcome: 'answered', value: 'y' },
};
const interruptFrame: ClientFrame = { ...head, kind: 'interrupt' };
const resumeFrame: ClientFrame = { ...head, kind: 'resume', fromSeq: 0 };

describe('protocol/frames 方向划分', () => {
  it('服务端帧与客户端帧的种类互不重叠', () => {
    const overlap = SERVER_FRAME_KINDS.filter((kind) =>
      (CLIENT_FRAME_KINDS as readonly string[]).includes(kind),
    );

    expect(overlap).toEqual([]);
    expect([...SERVER_FRAME_KINDS]).toEqual(['event', 'request']);
    expect([...CLIENT_FRAME_KINDS]).toEqual(['reply', 'interrupt', 'resume']);
  });

  it.each([
    ['event', true],
    ['request', true],
    ['reply', false],
    ['telepathy', false],
  ])('isServerFrameKind(%s) === %s', (kind, expected) => {
    expect(isServerFrameKind(kind)).toBe(expected);
  });

  it.each([
    ['reply', true],
    ['interrupt', true],
    ['resume', true],
    ['event', false],
  ])('isClientFrameKind(%s) === %s', (kind, expected) => {
    expect(isClientFrameKind(kind)).toBe(expected);
  });

  it.each<[string, Frame, boolean]>([
    ['event', eventFrame, true],
    ['request', requestFrame, true],
    ['reply', replyFrame, false],
    ['interrupt', interruptFrame, false],
    ['resume', resumeFrame, false],
  ])('isServerFrame(%s 帧) === %s', (_name, frame, expected) => {
    expect(isServerFrame(frame)).toBe(expected);
    expect(isClientFrame(frame)).toBe(!expected);
  });
});

describe('protocol/frames 逐类守卫', () => {
  const frames: Frame[] = [eventFrame, requestFrame, replyFrame, interruptFrame, resumeFrame];

  it.each<[string, (frame: Frame) => boolean, string]>([
    ['isEventFrame', isEventFrame, 'event'],
    ['isRequestFrame', isRequestFrame, 'request'],
    ['isReplyFrame', isReplyFrame, 'reply'],
    ['isInterruptFrame', isInterruptFrame, 'interrupt'],
    ['isResumeFrame', isResumeFrame, 'resume'],
  ])('%s 只对对应 kind 为真', (_name, guard, kind) => {
    expect(frames.filter(guard).map((frame) => frame.kind)).toEqual([kind]);
  });
});
