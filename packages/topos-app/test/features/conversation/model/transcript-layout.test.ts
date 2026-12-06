import { describe, expect, it } from 'vitest';
import {
  nextTranscriptLayout,
  transcriptLayoutOf,
  type TranscriptLayoutInput,
} from '@/features/conversation/model/transcript/transcript-layout.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/*
 * 守的不变量：流式增量只换那一行所在的轮次，其余轮次的块身份不变（下游 memo 才命中），
 * 且结果与完整派生逐项相等；其余变化一律走完整派生。
 */
function rowsOf(turns: number): GuiRow[] {
  return Array.from(
    { length: turns },
    (_, index) =>
      [
        {
          id: `u${String(index)}`,
          kind: 'text',
          role: 'user',
          text: `问 ${String(index)}`,
          seq: index * 2 + 1,
          frozen: true,
        },
        {
          id: `a${String(index)}`,
          kind: 'text',
          role: 'assistant',
          text: `答 ${String(index)}`,
          seq: index * 2 + 2,
          frozen: true,
        },
      ] as GuiRow[],
  ).flat();
}

function inputOf(rows: readonly GuiRow[]): TranscriptLayoutInput {
  return { rows, durations: [], statuses: [], finishedAts: [], runIds: [], sessionFiles: [] };
}

const SHARED = inputOf([]);
function withRows(rows: readonly GuiRow[]): TranscriptLayoutInput {
  return { ...SHARED, rows };
}

describe('转录派生的流式快路径', () => {
  const base = rowsOf(20);
  const streaming = [...base.slice(0, -1), { ...base.at(-1)!, frozen: false }];
  const first = withRows(streaming);
  const firstLayout = transcriptLayoutOf(first);

  it('只改一段未定稿正文时，其余轮次的块原样沿用，结果与完整派生相等', () => {
    const rows = [...streaming.slice(0, -1), { ...streaming.at(-1)!, text: '答 19 继续写' }];
    const next = nextTranscriptLayout({ input: first, layout: firstLayout }, withRows(rows));
    expect(next.blocks.slice(0, -1)).toEqual(firstLayout.blocks.slice(0, -1));
    next.blocks.slice(0, -1).forEach((block, index) => {
      expect(block).toBe(firstLayout.blocks[index]);
    });
    expect(next.blocks).toEqual(transcriptLayoutOf(withRows(rows)).blocks);
  });

  it('定稿、增行或改了正文以外的字段时走完整派生', () => {
    const frozen = [...streaming.slice(0, -1), { ...streaming.at(-1)!, frozen: true }];
    const grown = [
      ...streaming,
      { id: 'u20', kind: 'text', role: 'user', text: '再问', seq: 99, frozen: true } as GuiRow,
    ];
    const renamed = [...streaming.slice(0, -1), { ...streaming.at(-1)!, runId: 'other' }];
    for (const rows of [frozen, grown, renamed]) {
      const next = nextTranscriptLayout({ input: first, layout: firstLayout }, withRows(rows));
      expect(next.blocks[0]).not.toBe(firstLayout.blocks[0]);
      expect(next.blocks).toEqual(transcriptLayoutOf(withRows(rows)).blocks);
    }
  });
});
