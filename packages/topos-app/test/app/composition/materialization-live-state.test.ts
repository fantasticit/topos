import {
  MATERIALIZATION_PENDING_NOTICE_CODE,
  MATERIALIZATION_RECOVERED_NOTICE_CODE,
  REPLAY_NOTICE_CODES,
} from '@topos/core/protocol';
import { describe, expect, it } from 'vitest';

import { applyEnvelope, emptyLive } from '@/app/composition/live-state.js';

function notice(code: string, seq: number) {
  return {
    type: 'frame' as const,
    sessionId: 's-materialization',
    frame: {
      v: 1 as const,
      vMinor: 35,
      runId: 'run-materialization',
      seq,
      ts: seq,
      kind: 'event' as const,
      event: { type: 'notice' as const, level: 'warn' as const, code, message: code },
    },
  };
}

describe('会话级展示物化恢复状态', () => {
  it('pending 持续挂在会话上，收到恢复事实后才清除', () => {
    const pending = applyEnvelope(emptyLive(), notice(MATERIALIZATION_PENDING_NOTICE_CODE, 1));
    expect(pending.materializationPendingSessions.has('s-materialization')).toBe(true);

    const recovered = applyEnvelope(pending, notice(MATERIALIZATION_RECOVERED_NOTICE_CODE, 2));
    expect(recovered.materializationPendingSessions.has('s-materialization')).toBe(false);
  });

  it('重启后从 replay pending 重建会话状态，实时 recovered 到达后解封', () => {
    const restarted = applyEnvelope(
      emptyLive(),
      notice(REPLAY_NOTICE_CODES.materializationPending, 1),
    );
    expect(restarted.materializationPendingSessions.has('s-materialization')).toBe(true);

    const recovered = applyEnvelope(restarted, notice(MATERIALIZATION_RECOVERED_NOTICE_CODE, 2));
    expect(recovered.materializationPendingSessions.has('s-materialization')).toBe(false);
  });
});
