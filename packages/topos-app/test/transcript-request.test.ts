import { describe, expect, it } from 'vitest';

import { applyFrame, emptyTranscript, surfaceRows } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

function permissionFrame(id: string): ServerFrame {
  return {
    v: 1,
    runId: 'r',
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

describe('转录 request 行', () => {
  it('input 帧投影成 request/input，不是 approval', () => {
    const state = applyFrame(emptyTranscript(), {
      v: 1,
      runId: 'r',
      seq: 1,
      ts: 1,
      kind: 'request',
      id: 'q1',
      request: { type: 'input', prompt: '哪边？', choices: [{ id: 'e', label: '东' }] },
    } as ServerFrame);
    const row = state.rows[0];
    expect([row?.kind, row?.requestType, row?.choiceIds, row?.id]).toEqual([
      'request',
      'input',
      ['e'],
      'q1',
    ]);
    expect(row?.preview).toBe('哪边？');
  });

  it('空预览的 request 仍出现在 surfaceRows', () => {
    const state = applyFrame(emptyTranscript(), permissionFrame('ap1'));
    expect(surfaceRows(state.rows).map((row) => row.kind)).toEqual(['request']);
  });

  it('permission 帧写入 callId、toolName、越界种类和强制来源', () => {
    const state = applyFrame(emptyTranscript(), {
      v: 1,
      runId: 'r',
      seq: 1,
      ts: 1,
      kind: 'request',
      id: 'ap1',
      request: {
        type: 'permission',
        callId: 'c1',
        toolName: 'Write',
        violation: {
          kind: 'path.outside',
          path: '/x',
          workspaceRoot: '/w',
          access: 'write',
          enforcedBy: 'kernel',
        },
      },
    } as ServerFrame);
    const row = state.rows[0];
    expect([
      row?.kind,
      row?.requestType,
      row?.callId,
      row?.toolName,
      row?.violationKind,
      row?.enforcedBy,
    ]).toEqual(['request', 'permission', 'c1', 'Write', 'path.outside', 'kernel']);
  });

  it('不认识的请求类型投影成 request/unknown', () => {
    const state = applyFrame(emptyTranscript(), {
      v: 1,
      runId: 'r',
      seq: 1,
      ts: 1,
      kind: 'request',
      id: 'u1',
      request: { type: '$unknown', unknownType: 'future', payload: {} },
    } as ServerFrame);
    expect([state.rows[0]?.kind, state.rows[0]?.requestType]).toEqual(['request', 'unknown']);
  });
});
