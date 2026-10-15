/**
 * 回执里的摘要规格（G2 / U4）进入转录行。
 *
 * 实时回执跟在一次调用的**第一帧**后面发出：流式入参时那是 `tool.pending`（入参未到），
 * 一次给全时是 `tool.started`（入参已到）。回放里回执是会话日志里的一条记录，排在调用
 * 之后。两种顺序都必须出同一行摘要，否则摘要会随帧序随机缺席。
 */
import { describe, expect, it } from 'vitest';
import {
  toolPresentationReceiptEvent,
  type ServerFrame,
  type ToolUiPresentation,
} from '@topos/core/protocol';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';

const CALL = 'call-spec';
const NAME = 'synthetic_tool';
const UI: ToolUiPresentation = {
  title: '合成工具',
  tone: 'cyan',
  icon: 'puzzle',
  summary: { from: 'input', fields: ['alpha', 'beta'] },
};

function frame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'run-spec', seq, ts: seq, kind: 'event', event } as unknown as ServerFrame;
}

const pending = (seq: number) =>
  frame(seq, { type: 'tool.pending', callId: CALL, name: NAME, bytes: 12 });
const started = (seq: number, input: unknown) =>
  frame(seq, { type: 'tool.started', callId: CALL, kind: 'other', name: NAME, input });
const finished = (seq: number) =>
  frame(seq, { type: 'tool.finished', callId: CALL, kind: 'other', name: NAME, status: 'ok' });
const receipt = (seq: number, uiPresentation: ToolUiPresentation = UI) =>
  frame(
    seq,
    toolPresentationReceiptEvent({ callId: CALL, uiPresentation }) as unknown as Record<
      string,
      unknown
    >,
  );

function summaryAfter(frames: readonly ServerFrame[]): string | undefined {
  return frames.reduce(applyFrame, emptyTranscript()).rows.find((row) => row.callId === CALL)
    ?.summary;
}

describe('回执摘要规格的两种帧序', () => {
  it('回执先到（入参未到）：入参一到就按规格出摘要', () => {
    expect(
      summaryAfter([pending(1), receipt(2), started(3, { alpha: '甲', beta: '乙' }), finished(4)]),
    ).toBe('甲');
  });

  it('入参先到：回执晚到时按已记录入参重算摘要', () => {
    expect(summaryAfter([started(1, { beta: '乙' }), receipt(2), finished(3)])).toBe('乙');
  });

  it('入参先到且已经有表内摘要时，owner 规格优先', () => {
    const fileTool = (seq: number, type: string) =>
      frame(seq, {
        type,
        callId: CALL,
        kind: 'read',
        name: 'Read',
        input: { path: 'a.md', alpha: '甲' },
      });
    expect(summaryAfter([fileTool(1, 'tool.started'), receipt(2)])).toBe('甲');
  });

  it('规格里的字段都缺席时不出摘要', () => {
    expect(summaryAfter([started(1, { gamma: '丙' }), receipt(2), finished(3)])).toBeUndefined();
    expect(summaryAfter([pending(1), receipt(2), started(3, { gamma: '丙' })])).toBeUndefined();
  });

  it('回执不带规格时维持现状：认不出的工具不出摘要', () => {
    const plain = { title: UI.title, tone: UI.tone, icon: UI.icon };
    expect(summaryAfter([started(1, { alpha: '甲' }), receipt(2, plain)])).toBeUndefined();
  });

  it('长入参在行上只留有界的一份，摘要与直接计算一致', () => {
    const long = `${' '.repeat(300)}${'名'.repeat(500)}`;
    const state = [started(1, { alpha: long, body: 'x'.repeat(5000) }), receipt(2)].reduce(
      applyFrame,
      emptyTranscript(),
    );
    const row = state.rows.find((item) => item.callId === CALL);
    expect(row?.summary).toBe(`${'名'.repeat(79)}…`);
    expect(JSON.stringify(row?.subjectInput ?? {}).length).toBeLessThan(1000);
  });
});
