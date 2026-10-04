import { describe, expect, it } from 'vitest';

import { requestStatusOf } from '@/features/conversation/model/requests/pending-request.js';
import {
  applyFrame,
  emptyTranscript,
  projectRequestRow,
  surfaceRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import type { ServerFrame } from '@topos/core/protocol';

function requestRow(id: string, requestType: 'permission' | 'input' | 'unknown'): GuiRow {
  return { id, kind: 'request', seq: 1, frozen: false, requestType };
}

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

  it('外部服务 permission 结构化投影访问地址与作用域', () => {
    const state = applyFrame(emptyTranscript(), {
      v: 1,
      runId: 'r',
      seq: 1,
      ts: 1,
      kind: 'request',
      id: 'ap-service',
      request: {
        type: 'permission',
        toolName: 'remote__documents__search',
        violation: {
          kind: 'host.tool',
          tool: 'remote__documents__search',
          scope: 'external-service',
          address: 'https://127.0.0.1:9443/service',
        },
      },
    } as ServerFrame);

    expect(state.rows[0]).toMatchObject({
      violationScope: 'external-service',
      accessAddress: 'https://127.0.0.1:9443/service',
    });
  });

  it('出队后同一 request 行不再 pending', () => {
    const row = requestRow('ap1', 'permission');
    expect(requestStatusOf(row, { pendingIds: ['ap1'], outcomes: {} })).toBe('pending');
    expect(requestStatusOf(row, { pendingIds: [], outcomes: { ap1: 'rejected' } })).toBe(
      'rejected',
    );
    expect(projectRequestRow(row, { pendingIds: ['ap1'], outcomes: {} }).frozen).toBe(false);
    expect(projectRequestRow(row, { pendingIds: [], outcomes: { ap1: 'rejected' } }).frozen).toBe(
      true,
    );
  });

  it('没有 outcome 的历史行冻结且不标 pending', () => {
    const row = requestRow('ap1', 'permission');
    expect(requestStatusOf(row, { pendingIds: [], outcomes: {} })).toBeUndefined();
    const projected = projectRequestRow(row, { pendingIds: [], outcomes: {} });
    expect(projected.frozen).toBe(true);
    expect(projected.status).toBeUndefined();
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
