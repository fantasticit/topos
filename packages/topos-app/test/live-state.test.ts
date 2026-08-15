import { describe, expect, it } from 'vitest';

import { applyEnvelope, emptyLive, reduceLive, upsertSession } from '@/live-state.js';
import { applyFrame, emptyTranscript } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

function eventFrame(seq: number, type: string, extra: Record<string, unknown> = {}): ServerFrame {
  return {
    v: 1,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type, ...extra },
  } as ServerFrame;
}

function permissionFrame(id: string): ServerFrame {
  return {
    v: 1,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'request',
    id,
    request: {
      type: 'permission',
      violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
    },
  } as ServerFrame;
}

describe('直播状态', () => {
  it('status 只改对应会话相位，不改另一会话', () => {
    let state = reduceLive(emptyLive(), {
      type: 'hydrate',
      sessions: [
        { sessionId: 'a', workspaceId: 'w', phase: 'idle', pendingApprovalIds: [] },
        { sessionId: 'b', workspaceId: 'w', phase: 'idle', pendingApprovalIds: [] },
      ],
    });
    state = applyEnvelope(state, { type: 'status', sessionId: 'b', phase: 'needs-input' });
    expect(state.sessions.map((session) => [session.sessionId, session.phase])).toEqual([
      ['a', 'idle'],
      ['b', 'needs-input'],
    ]);
  });

  it('permission 请求钉在所属会话，frame 进入该会话转录', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'running',
      pendingApprovalIds: [],
    });
    state = applyEnvelope(state, { type: 'frame', sessionId: 's1', frame: permissionFrame('ap1') });
    state = applyEnvelope(state, {
      type: 'frame',
      sessionId: 's1',
      frame: eventFrame(2, 'message.delta', { text: 'hi', channel: 'answer' }),
    });
    const row = state.transcripts.s1;
    expect([
      state.sessions[0]?.pendingApprovalIds,
      state.sessions[0]?.phase,
      row && applyFrame(emptyTranscript(), permissionFrame('ap1')).rows[0]?.kind,
      row?.rows.some((item) => item.kind === 'text'),
    ]).toEqual([['ap1'], 'needs-input', 'approval', true]);
  });
});
