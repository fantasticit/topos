/**
 * 一行工具调用由它的帧折出来（转录与插件卡片里的执行导轨共用这一份折法）。
 */
import { describe, expect, it } from 'vitest';

import type { ProcessRowView } from '@/shared/lib/process-row.js';
import { mergedToolRow, toolRowFieldsOf } from '@/shared/lib/tool-row.js';

type Frame = Readonly<Record<string, unknown>>;

function fold(frames: readonly Frame[]): ProcessRowView | undefined {
  let row: ProcessRowView | undefined;
  for (const frame of frames) {
    row = mergedToolRow(row, toolRowFieldsOf(row, frame, 'c1'));
  }
  return row;
}

const started = { type: 'tool.started', callId: 'c1', name: 'Bash', kind: 'exec', input: {} };

describe('工具行的折法', () => {
  it('同一段输出分几片到达与一次到达，报出的省略字数相同（记号不算省掉的字符）', () => {
    const text = `${'a'.repeat(300)}${'b'.repeat(300)}END`;
    const once = fold([started, { type: 'tool.progress', callId: 'c1', text }]);
    const pieces = fold([
      started,
      { type: 'tool.progress', callId: 'c1', text: text.slice(0, 250) },
      { type: 'tool.progress', callId: 'c1', text: text.slice(250, 400) },
      { type: 'tool.progress', callId: 'c1', text: text.slice(400) },
    ]);

    expect(pieces).toEqual(once);
    expect(once?.previewOmitted).toBe(text.length - 197);
  });

  it('压缩过的进度帧自报省掉的字数，折出的行与逐帧折的相同', () => {
    const text = `${'h'.repeat(1000)}${'m'.repeat(5000)}${'t'.repeat(1000)}`;
    const full = fold([started, { type: 'tool.progress', callId: 'c1', text }]);
    const shrunk = fold([
      started,
      {
        type: 'tool.progress',
        callId: 'c1',
        text: `${text.slice(0, 1000)}${text.slice(-1000)}`,
        omitted: 5000,
      },
    ]);

    expect(shrunk).toEqual(full);
  });

  it('只有进度帧认 omitted；收场后迟到的帧不把行拉回进行中', () => {
    const row = fold([
      started,
      { type: 'tool.finished', callId: 'c1', name: 'Bash', kind: 'exec', status: 'ok', omitted: 9 },
      { type: 'tool.progress', callId: 'c1', text: '迟到' },
    ]);

    expect(row?.previewOmitted).toBeUndefined();
    expect(row?.frozen).toBe(true);
  });
});
