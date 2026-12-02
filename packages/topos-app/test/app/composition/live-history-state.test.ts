import { expect, it } from 'vitest';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';
import { emptyTranscript } from '@/features/conversation/model/index.js';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';
it('新帧到达后迟到快照不能清空当前转录', () => {
  const transcript = emptyTranscript();
  const state = { ...emptyLive(), transcripts: { s: transcript } };
  const staleRows = [...transcript.rows];
  const result = reduceLive(state, {
    type: 'history-snapshot',
    sessionId: 's',
    rows: staleRows,
    envelope: { type: 'frames', sessionId: 's', frames: [], replay: true },
  });
  expect(result).toBe(state);
  expect(
    reduceLive(state, {
      type: 'history-snapshot',
      sessionId: 's',
      rows: transcript.rows,
      envelope: { type: 'frames', sessionId: 's', frames: [], replay: true },
    }),
  ).not.toBe(state);
});
it('历史失效通知通过桥接解析，无效作用域或版本不进入订阅', () => {
  const event = {
    type: 'task.history.changed',
    ref: { workspaceId: 'w', sessionId: 's' },
    historyRevision: 9,
    ownerEpoch: 'e',
    operationId: 'op',
    kind: 'fork',
    invalidatedSeqs: [2, 3],
    derivedRef: { workspaceId: 'w', sessionId: 'derived' },
  };
  expect(parseClientEnvelope(event)).toEqual(event);
  expect(parseClientEnvelope({ ...event, ref: null })).toBeUndefined();
  expect(parseClientEnvelope({ ...event, historyRevision: -1 })).toBeUndefined();
});
it('只有 attach 收尾名单使空会话就绪，重连清除连接就绪记录', () => {
  const state = emptyLive();
  const status = { type: 'status', sessionId: 'empty', phase: 'idle' } as const;
  const before = reduceLive(state, { type: 'envelope', envelope: status });
  expect(before.readySessions.has('empty')).toBe(false);
  const after = reduceLive(before, { type: 'envelope', envelope: { ...status, pending: [] } });
  expect(after.readySessions.has('empty')).toBe(true);
  expect(after.transcripts['empty']).toBeUndefined();
  const reconnected = reduceLive(after, { type: 'connected', connected: false });
  expect(reconnected.readySessions.size).toBe(0);
});
