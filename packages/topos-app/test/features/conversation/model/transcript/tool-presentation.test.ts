import { describe, expect, it } from 'vitest';
import { toolPresentationReceiptEvent } from '@topos/core/protocol';

import { toolIdentityOf } from '@/shared/lib/agent-identity.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';

describe('工具所有者展示快照', () => {
  it('从服务端帧进入转录行，未知 tone/icon 在 UI 闭集降级', () => {
    const started = applyFrame(emptyTranscript(), {
      v: 2,
      vMinor: 35,
      runId: 'run-presented',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: {
        type: 'tool.started',
        callId: 'call-presented',
        kind: 'other',
        name: 'opaque-tool-name',
      },
    });
    const presented = applyFrame(started, {
      v: 2,
      vMinor: 35,
      runId: 'run-presented',
      seq: 2,
      ts: 2,
      kind: 'event',
      event: toolPresentationReceiptEvent({
        callId: 'call-presented',
        uiPresentation: {
          title: '插件自定义操作',
          tone: 'owner-future-tone',
          icon: 'owner-future-icon',
        },
      }),
    });
    const state = applyFrame(presented, {
      v: 2,
      vMinor: 35,
      runId: 'run-presented',
      seq: 3,
      ts: 3,
      kind: 'event',
      event: {
        type: 'tool.finished',
        callId: 'call-presented',
        kind: 'other',
        name: 'opaque-tool-name',
        status: 'ok',
      },
    });
    const row = state.rows[0];

    expect(row?.uiPresentation).toEqual({
      title: '插件自定义操作',
      tone: 'owner-future-tone',
      icon: 'owner-future-icon',
    });
    expect(toolIdentityOf(row?.name, row?.uiPresentation)).toEqual({
      label: '插件自定义操作',
      tone: 'slate',
      icon: 'puzzle',
    });
  });

  it('回执内层 runId 决定归属，不会误改外层传输轮次的同名调用', () => {
    const first = applyFrame(emptyTranscript(), {
      v: 2,
      vMinor: 35,
      runId: 'outer-run',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: { type: 'tool.started', callId: 'same-call', kind: 'other', name: 'outer-tool' },
    });
    const started = applyFrame(first, {
      v: 2,
      vMinor: 35,
      runId: 'inner-run',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: { type: 'tool.started', callId: 'same-call', kind: 'other', name: 'inner-tool' },
    });
    const state = applyFrame(started, {
      v: 2,
      vMinor: 35,
      runId: 'outer-run',
      seq: 2,
      ts: 2,
      kind: 'event',
      event: {
        type: '$unknown',
        unknownType: 'topos.presentation.materialized',
        payload: {
          type: 'topos.presentation.materialized',
          callId: 'same-call',
          uiPresentation: { title: '内层操作', tone: 'blue', icon: 'puzzle' },
          runId: 'inner-run',
        },
      },
    });

    expect(state.rows.find((row) => row.runId === 'inner-run')?.uiPresentation).toMatchObject({
      title: '内层操作',
    });
    expect(state.rows.find((row) => row.runId === 'outer-run')?.uiPresentation).toBeUndefined();
  });
});
