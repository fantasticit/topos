/**
 * **参数接收进度只留最后一条——两条路同一条规矩。**
 *
 * 日志回放那条路一直是这么做的（`compactExternalPending`）；内存直连那条路不是。
 * 实测同一条会话：回放走 921 条事件、客户端折叠 10 ms；内存直连走 9734 帧、折叠
 * 312 ms，而两边折出来的行数完全相同（295 行、17 块）。同一段历史两条路差 31 倍，
 * 差的全是这些帧。
 */
import { expect, it } from 'vitest';

import { attachFrames } from '@/session-frames.js';
import { createServerJournal } from '@topos/core/protocol';

function pendingFrames(callId: string, steps: readonly number[]) {
  const journal = createServerJournal({ runId: 'run-1' });
  return steps.map((bytes) => journal.event({ type: 'tool.pending', callId, name: 'Bash', bytes }));
}

it('内存直连补发时，同一次调用的参数进度只留最后一条', () => {
  const frames = pendingFrames('turn:bash', [0, 1024, 2048, 3072]);
  const kept = attachFrames({ journal: undefined, remembered: frames, fromSeq: 0, resent: false });
  expect(kept).toEqual([frames.at(-1)]);
});

it('不同调用各留各的最后一条', () => {
  const a = pendingFrames('turn:a', [0, 1024]);
  const b = pendingFrames('turn:b', [0, 2048]);
  const kept = attachFrames({
    journal: undefined,
    remembered: [...a, ...b],
    fromSeq: 0,
    resent: false,
  });
  expect(kept).toEqual([a.at(-1), b.at(-1)]);
});

it('其余帧一条不动', () => {
  const journal = createServerJournal({ runId: 'run-1' });
  const started = journal.event({
    type: 'tool.started',
    callId: 'turn:bash',
    name: 'Bash',
    kind: 'exec',
    input: {},
  });
  const finished = journal.event({
    type: 'tool.finished',
    callId: 'turn:bash',
    kind: 'exec',
    name: 'Bash',
    status: 'ok',
  });
  const kept = attachFrames({
    journal: undefined,
    remembered: [started, finished],
    fromSeq: 0,
    resent: false,
  });
  expect(kept).toEqual([started, finished]);
});
