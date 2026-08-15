import { describe, expect, it } from 'vitest';

import {
  decodeClientFrame,
  decodeFrame,
  decodeServerFrame,
  encodeFrame,
  parseClientFrame,
  parseFrame,
  parseServerFrame,
} from '@/protocol/codec';
import type { ClientFrame, ServerFrame } from '@/protocol/frames';
import { PROTOCOL_VERSION } from '@/protocol/version';

const base = { v: PROTOCOL_VERSION, runId: 'run-1', ts: 1_700_000_000_000 } as const;

const eventFrame: ServerFrame = {
  ...base,
  seq: 1,
  kind: 'event',
  event: { type: 'message.delta', channel: 'answer', text: '你好' },
};

const requestFrame: ServerFrame = {
  ...base,
  seq: 2,
  kind: 'request',
  id: 'req-1',
  request: {
    type: 'permission',
    violation: { kind: 'path.outside', path: '/etc/hosts', workspaceRoot: '/ws', access: 'read' },
  },
};

const replyFrame: ClientFrame = {
  ...base,
  seq: 1,
  kind: 'reply',
  id: 'req-1',
  payload: { type: 'permission', decision: 'allowed-once' },
};

const interruptFrame: ClientFrame = {
  ...base,
  seq: 2,
  kind: 'interrupt',
  reason: 'user-stop',
};

const resumeFrame: ClientFrame = {
  ...base,
  seq: 3,
  kind: 'resume',
  fromSeq: 42,
};

describe('protocol/codec 帧编解码往返', () => {
  it('event 帧编码后解码回完全相同的结构', () => {
    const decoded = decodeServerFrame(encodeFrame(eventFrame));

    expect(decoded).toEqual({ ok: true, frame: eventFrame });
  });

  it('request 帧往返保留 id 与结构化的边界信息', () => {
    const decoded = decodeServerFrame(encodeFrame(requestFrame));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.frame).toEqual(requestFrame);
  });

  it.each([
    ['reply', replyFrame],
    ['interrupt', interruptFrame],
    ['resume', resumeFrame],
  ])('%s 帧往返保持不变', (_name, frame) => {
    const decoded = decodeClientFrame(encodeFrame(frame));

    expect(decoded).toEqual({ ok: true, frame });
  });

  it('编码结果是单行 JSON，可直接用于 JSON-lines 传输', () => {
    const line = encodeFrame({
      ...eventFrame,
      event: { type: 'message.delta', channel: 'answer', text: '第一行\n第二行' },
    });

    expect(line.includes('\n')).toBe(false);
    expect(JSON.parse(line)).toMatchObject({ kind: 'event' });
  });

  it('同一个帧经 stdio 行协议与 SSE data 段解码结果一致', () => {
    const wire = encodeFrame(eventFrame);
    // stdio：一行一帧，带行尾换行
    const viaStdio = decodeFrame(`${wire}\n`);
    // SSE：传输层剥掉 `data: ` 前缀并自行 JSON.parse，协议层只收已解析的值
    const sseChunk = `data: ${wire}`;
    const viaSse = parseFrame(JSON.parse(sseChunk.slice('data: '.length)));

    expect(viaStdio).toEqual({ ok: true, frame: eventFrame });
    expect(viaSse).toEqual(viaStdio);
  });

  it('已解析的值也能按方向收窄：parseServerFrame / parseClientFrame', () => {
    const serverValue: unknown = JSON.parse(encodeFrame(eventFrame));
    const clientValue: unknown = JSON.parse(encodeFrame(replyFrame));

    expect(parseServerFrame(serverValue)).toEqual({ ok: true, frame: eventFrame });
    expect(parseClientFrame(clientValue)).toEqual({ ok: true, frame: replyFrame });
  });

  it('parseServerFrame 拒绝客户端帧', () => {
    const decoded = parseServerFrame(JSON.parse(encodeFrame(resumeFrame)));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.error.code).toBe('wrong-direction');
  });

  it('帧必须是对象，数组与标量都被拒绝', () => {
    expect(parseFrame([1, 2, 3])).toEqual({
      ok: false,
      error: expect.objectContaining({ code: 'not-an-object' }),
    });
    expect(parseFrame('frame')).toEqual({
      ok: false,
      error: expect.objectContaining({ code: 'not-an-object' }),
    });
  });

  it('非法 JSON 返回结构化错误而非抛异常', () => {
    const decoded = decodeFrame('{ 不是 JSON');

    expect(decoded).toEqual({
      ok: false,
      error: expect.objectContaining({ code: 'malformed-json' }),
    });
  });

  it('未知 kind 被拒绝', () => {
    const decoded = decodeFrame(JSON.stringify({ ...base, seq: 1, kind: 'telepathy' }));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.error.code).toBe('unknown-kind');
  });

  it('方向不符的帧被拒绝：客户端解码器不接受服务端帧', () => {
    const decoded = decodeClientFrame(encodeFrame(eventFrame));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.error.code).toBe('wrong-direction');
  });

  it.each([
    ['缺少 runId', { v: PROTOCOL_VERSION, seq: 1, ts: 1, kind: 'interrupt' }],
    ['seq 非数字', { ...base, seq: 'one', kind: 'interrupt' }],
    ['event 载荷不是对象', { ...base, seq: 1, kind: 'event', event: 42 }],
    [
      'request 缺少 id',
      { ...base, seq: 1, kind: 'request', request: { type: 'input', prompt: 'x' } },
    ],
    ['resume 缺少 fromSeq', { ...base, seq: 1, kind: 'resume' }],
  ])('结构非法的帧被拒绝：%s', (_name, raw) => {
    const decoded = decodeFrame(JSON.stringify(raw));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(['missing-field', 'invalid-field']).toContain(decoded.error.code);
  });
});
