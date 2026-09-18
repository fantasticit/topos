/**
 * **分块不换行对象的身份。**
 *
 * 转录里的过程卡是 `memo` 过的，靠的是行对象只在它自己变了时才换。`groupTurns` 每帧
 * 都跑，它要是每次都给外部 Agent 那几轮的行复制一份（补上 `speaker`），那几轮的每一张
 * 卡就每帧重画。
 */
import { describe, expect, it } from 'vitest';

import { groupTurns } from '@/features/conversation/model/transcript/transcript-model.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const ROWS: readonly GuiRow[] = [
  { id: 'u', kind: 'text', role: 'user', frozen: true, seq: 1, text: '看一下' },
  {
    id: 't',
    kind: 'text',
    role: 'assistant',
    frozen: true,
    seq: 2,
    text: '好',
    speaker: 'Codex',
    runId: 'x1',
  },
  { id: 'k', kind: 'tool', frozen: true, seq: 3, name: 'Read', runId: 'x1' },
];

function assistantRows(rows: readonly GuiRow[]): readonly GuiRow[] {
  const block = groupTurns(rows).find((item) => item.kind === 'assistant');
  return block?.kind === 'assistant' ? block.rows : [];
}

describe('groupTurns 的行身份', () => {
  it('自己带着 speaker 的行原样交回', () => {
    expect(assistantRows(ROWS)[0]).toBe(ROWS[1]);
  });

  it('补上 speaker 的行，两次分块给出同一个对象', () => {
    const first = assistantRows(ROWS)[1];
    expect(first?.speaker).toBe('Codex');
    expect(assistantRows(ROWS)[1]).toBe(first);
  });
});
