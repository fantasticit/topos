/**
 * 插件工具的摘要由回执里的规格驱动（G2 / U4），App 不认任何插件工具名。
 *
 * 从前 App 的摘要表里替某个插件写着「这两件工具取 name」；搬回 owner 之后，App 只读
 * 回执里封存的规格，用 `@topos/core/protocol` 的同一个纯函数从已记录入参算出摘要。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { toolPresentationReceiptPayload, type ServerFrame } from '@topos/core/protocol';

import { applyEnvelope, emptyLive } from '@/app/composition/live-state.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';

const SESSION_ID = 'summary-spec-tools';
const RUN_ID = 'summary-spec-run';
const NAME = 'synthetic_owner_tool';
const UI = {
  title: '合成操作',
  tone: 'cyan',
  icon: 'puzzle',
  summary: { from: 'input' as const, fields: ['name', 'id'] as [string, ...string[]] },
};

afterEach(cleanup);

function frame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: RUN_ID, seq, ts: seq, kind: 'event', event } as unknown as ServerFrame;
}

function receipt(seq: number, callId: string): ServerFrame {
  // 线上形态：逃生舱事件的载荷就是线上 `event`，解码器再把它包回 `$unknown`。
  return frame(seq, { ...toolPresentationReceiptPayload({ callId, uiPresentation: UI }) });
}

function callFrames(
  callId: string,
  input: Record<string, unknown>,
  base: number,
  receiptFirst: boolean,
): readonly ServerFrame[] {
  const started = (seq: number) =>
    frame(seq, { type: 'tool.started', callId, kind: 'other', name: NAME, input });
  const finished = frame(base + 3, {
    type: 'tool.finished',
    callId,
    kind: 'other',
    name: NAME,
    status: 'ok',
  });
  return receiptFirst
    ? [
        frame(base, { type: 'tool.pending', callId, name: NAME, bytes: 8 }),
        receipt(base + 1, callId),
        started(base + 2),
        finished,
      ]
    : [started(base), receipt(base + 1, callId), finished];
}

describe('插件工具摘要规格进入 App 转录的真实帧链', () => {
  it('两种帧序都出摘要；首字段缺席回落次字段；都缺席不出摘要', () => {
    const frames = [
      ...callFrames('call-a', { name: '发布' }, 1, true),
      ...callFrames('call-b', { name: '发布' }, 11, false),
      ...callFrames('call-c', { id: 'release' }, 21, true),
      ...callFrames('call-d', { other: 'x' }, 31, false),
    ];
    const state = applyEnvelope(emptyLive(), { type: 'frames', sessionId: SESSION_ID, frames });
    const rows = state.transcripts[SESSION_ID]?.rows ?? [];

    expect(rows.map((row) => [row.callId, row.summary])).toEqual([
      ['call-a', '发布'],
      ['call-b', '发布'],
      ['call-c', 'release'],
      ['call-d', undefined],
    ]);
    expect(rows.every((row) => row.frozen)).toBe(true);

    const row = rows[0];
    if (row === undefined) {
      throw new Error('合成工具未生成转录行');
    }
    const { container } = render(<ProcessCard row={row} />);
    expect(container.querySelector('[data-row="tool"][data-call-id="call-a"]')).not.toBeNull();
  });
});
