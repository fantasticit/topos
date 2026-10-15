/**
 * **一条 request 帧不许把去重状态清掉。**
 *
 * 原来的形态是"换了运行就把 `seen` 整个清空"，而 `applyFrame` 的 request 分支忘了
 * 带上"这一套序号属于哪一轮"——`RequestFrame` 的 `runId` 是必填的，于是每次审批 /
 * `ask_user` 之后的第一帧都会被判成换了运行：`seen` 清空 → 续传重发的旧帧全部放行，
 * 内容重复拼进气泡。
 *
 * 如今去重键是「运行标识 + 序号」，集合**从不清空**（见 `transcript-model.ts` 的
 * `seenKeyOf`），这一类判错整个不存在了。两条判据照旧钉着两头：重发的要吃掉，
 * 新一轮的要进得来。
 */
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

function delta(seq: number, text: string): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type: 'message.delta', channel: 'answer', text },
  } as unknown as ServerFrame;
}

function request(seq: number): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'request',
    id: `q${String(seq)}`,
    request: {
      type: 'input',
      prompt: '要继续吗',
    },
  } as unknown as ServerFrame;
}

function answerText(state: ReturnType<typeof emptyTranscript>): string {
  return state.rows
    .filter((row) => row.kind === 'text')
    .map((row) => row.text ?? row.preview ?? '')
    .join('|');
}

describe('中间夹着一条 request 帧', () => {
  it('之后重发的旧帧照样被去重吃掉', () => {
    let state = emptyTranscript();
    state = applyFrame(state, delta(1, 'A'));
    state = applyFrame(state, request(2));
    state = applyFrame(state, delta(3, 'B'));

    // 断线续传把 seq=1 又发了一遍。
    state = applyFrame(state, delta(1, 'A'));

    expect(answerText(state)).not.toContain('BA');
  });

  it('新一轮的同号帧照样进得来——上一条不是把去重卡死了', () => {
    let state = emptyTranscript();
    state = applyFrame(state, delta(1, 'A'));

    // 新一轮运行，seq 从头开始，内容必须进得来。
    state = applyFrame(state, {
      v: 2,
      runId: 'r2',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: { type: 'message.delta', channel: 'answer', text: 'C' },
    } as unknown as ServerFrame);

    expect(answerText(state)).toContain('C');
  });
});
