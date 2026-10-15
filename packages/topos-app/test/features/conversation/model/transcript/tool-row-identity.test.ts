/**
 * **两次运行里的同一个 `callId`，是两次调用。**
 *
 * `rowIdOf` 郑重其事地给每种行都加了 runId 前缀（跨运行撞 React key 那次就是这么修的），
 * 唯独 `upsertTool` 拿裸 `callId` 当 id 和归组键。
 *
 * 而 `topos-core` 的 `chunks.ts` 在提供方不给 id 时会合成 `topos-tool-${index}`——
 * index 是**单次响应内**的序号，每一轮都从 0 开始。于是这类提供方下，第二轮的第一个
 * 工具调用 `topos-tool-0` 命中 `findIndex`，直接**覆盖**第一轮那一行：新调用画在很上面
 * 的旧位置，旧调用的名字和输出被抹掉。
 */
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

function started(runId: string, seq: number, callId: string, name: string): ServerFrame {
  return {
    v: 2,
    runId,
    seq,
    ts: seq,
    kind: 'event',
    event: { type: 'tool.started', callId, name },
  } as unknown as ServerFrame;
}

describe('两轮运行合成了同一个 callId', () => {
  it('画成两行，不是后一次盖掉前一次', () => {
    let state = emptyTranscript();
    state = applyFrame(state, started('r1', 1, 'topos-tool-0', 'Read'));
    state = applyFrame(state, started('r2', 1, 'topos-tool-0', 'Bash'));

    const tools = state.rows.filter((row) => row.kind === 'tool');
    expect(tools.map((row) => row.name)).toEqual(['Read', 'Bash']);
  });

  it('同一轮里的同一个 callId 仍然归成一行——那才是它该合并的时候', () => {
    let state = emptyTranscript();
    state = applyFrame(state, started('r1', 1, 'c-1', 'Read'));
    state = applyFrame(state, {
      v: 2,
      runId: 'r1',
      seq: 2,
      ts: 2,
      kind: 'event',
      event: { type: 'tool.finished', callId: 'c-1', name: 'Read' },
    } as unknown as ServerFrame);

    expect(state.rows.filter((row) => row.kind === 'tool')).toHaveLength(1);
  });

  it('行的标识跨运行不重复——React 会拿它当 key', () => {
    let state = emptyTranscript();
    state = applyFrame(state, started('r1', 1, 'topos-tool-0', 'Read'));
    state = applyFrame(state, started('r2', 1, 'topos-tool-0', 'Bash'));

    const ids = state.rows.filter((row) => row.kind === 'tool').map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
