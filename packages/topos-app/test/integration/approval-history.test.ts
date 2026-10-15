import { expect, it } from 'vitest';
import type { RequestFrame } from '@topos/core/protocol';
import {
  applyEnvelope,
  emptyLive,
  reduceLive,
  upsertSession,
} from '@/app/composition/live-state.js';
import { answeredPartsOf } from '@/features/conversation/model/requests/pending-request.js';
import { projectRequestRow } from '@/features/conversation/model/transcript/transcript-model.js';

it.each(['session', 'workspace'] as const)(
  '候选编号经过真实应答折叠后保留 %s 授权范围',
  (scope) => {
    const frame: RequestFrame = {
      v: 2,
      vMinor: 27,
      seq: 1,
      ts: 1,
      runId: 'r',
      kind: 'request',
      id: 'p',
      request: {
        type: 'permission',
        violation: { kind: 'host.tool', tool: 'T' },
        candidates: [{ id: 'grant', action: 'allow', scope }],
      },
    };
    let state = upsertSession(emptyLive(), {
      sessionId: 's',
      workspaceId: 'w',
      phase: 'running',
      pendingRequests: [],
    });
    state = applyEnvelope(state, { type: 'frame', sessionId: 's', frame });
    state = reduceLive(state, {
      type: 'answered',
      sessionId: 's',
      requestId: 'p',
      ...answeredPartsOf({ type: 'permission', decision: 'allowed-once', candidateId: 'grant' }),
    });
    const outcomes = state.sessions[0]?.requestOutcomes ?? {};
    expect(outcomes['p']).toMatchObject({ candidateId: 'grant' });
    const row = state.transcripts['s']?.rows[0];
    if (row === undefined) {
      throw new Error('缺少审批记录');
    }
    expect(projectRequestRow(row, { pendingIds: [], outcomes })).toMatchObject({
      approvalScope: scope,
      status: 'answered',
    });
  },
);
