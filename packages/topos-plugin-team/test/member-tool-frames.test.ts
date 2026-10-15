/**
 * 工具帧的压缩**不改变折出结果**：卡上的工具行由界面按与转录同一份折法（`@topos/ui` 的
 * `tool-row`）从压缩后的帧折出，必须与逐帧折的那一行逐字相同——否则同一次调用在卡里与在转录里
 * 长得不一样。
 */
import { describe, expect, it } from 'vitest';

import { mergedToolRow, toolRowFieldsOf } from '@topos/ui/shared/lib/tool-row.js';
import type { ProcessRowView } from '@topos/ui/shared/lib/process-row.js';

import { toolFrameBookOf, toolFramesOf, withToolFrame } from '@/member-tool-frames.js';

type Frame = Readonly<Record<string, unknown>>;

function fold(frames: readonly Frame[]): ProcessRowView | undefined {
  let row: ProcessRowView | undefined;
  for (const frame of frames) {
    row = mergedToolRow(row, toolRowFieldsOf(row, frame, 'c1'));
  }
  return row;
}

function compressed(frames: readonly Frame[]): readonly Frame[] {
  let frameBook = toolFrameBookOf([]);
  for (const frame of frames) {
    // 每一步都经「卡上存的帧 → 还原压缩态」走一遍：与产线逐帧更新卡的路径相同。
    frameBook = withToolFrame(toolFrameBookOf(toolFramesOf(frameBook, 'c1')), frame);
  }
  return toolFramesOf(frameBook, 'c1');
}

function run(chunks: readonly string[], input: unknown): Frame[] {
  return [
    { type: 'tool.pending', callId: 'c1', name: 'Bash', bytes: 0 },
    { type: 'tool.pending', callId: 'c1', name: 'Bash', bytes: 2048 },
    { type: 'tool.started', callId: 'c1', name: 'Bash', kind: 'exec', input },
    ...chunks.map((text) => ({ type: 'tool.progress', callId: 'c1', text })),
    { type: 'tool.finished', callId: 'c1', name: 'Bash', kind: 'exec', status: 'error' },
  ];
}

describe('工具帧压缩与转录折法逐字相同', () => {
  it.each([
    ['没有输出', []],
    ['短输出', ['a', 'bc', 'def']],
    ['刚好超过一行上限', ['x'.repeat(150), 'y'.repeat(80)]],
    ['几千帧长输出', Array.from({ length: 3000 }, (_, i) => `line ${String(i)}\n`)],
    ['单帧巨量输出', ['z'.repeat(50_000), 'tail-end']],
  ])('%s', (_name, chunks) => {
    const input = { command: `rg -n ${'q'.repeat(5000)}`, description: '找出布局', path: '/repo' };
    const frames = run(chunks, input);

    const shrunk = compressed(frames);

    expect(fold(shrunk)).toEqual(fold(frames));
    expect(JSON.stringify(shrunk).length).toBeLessThan(8_000);
  });
});
