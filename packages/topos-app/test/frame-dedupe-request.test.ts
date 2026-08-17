/**
 * **一条 request 帧不许把去重状态清掉。**
 *
 * `applyFrame` 的 request 分支直接 `return { lastSeq, seen, rows }`——**不带
 * `seenRunId`**。而那一句的下面就写着「在这一处统一补上：`applyEvent` 有十来个
 * return 分支，逐个带这个字段迟早漏掉一个」——漏的正是它上面那一支。
 *
 * `RequestFrame` 的 `runId` 是必填的，所以每次审批 / `ask_user` 都会触发：
 * 此后第一帧的 `fresh` 判成 true → `seen` 清空 → 续传重发的旧帧全部放行，
 * 内容重复拼进气泡。
 *
 * 判据落在**重发的那一帧有没有被吃掉**上。
 */
import { describe, expect, it } from 'vitest';

import { applyFrame, emptyTranscript } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

function delta(seq: number, text: string): ServerFrame {
  return {
    v: 1,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type: 'message.delta', channel: 'answer', text },
  } as unknown as ServerFrame;
}

function request(seq: number): ServerFrame {
  return {
    v: 1,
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

  it('换了一次运行时该清的还是要清——上一条不是把去重卡死了', () => {
    let state = emptyTranscript();
    state = applyFrame(state, delta(1, 'A'));

    // 新一轮运行，seq 从头开始，内容必须进得来。
    state = applyFrame(state, {
      v: 1,
      runId: 'r2',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: { type: 'message.delta', channel: 'answer', text: 'C' },
    } as unknown as ServerFrame);

    expect(answerText(state)).toContain('C');
  });
});
