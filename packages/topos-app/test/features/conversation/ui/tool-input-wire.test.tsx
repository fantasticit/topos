/**
 * Wire：入参摘要要真的从帧走到卡片上。
 *
 * 纯函数那一层已经钉住了（`tool-input.test.ts`），但本仓库栽过的正是接线这一档——
 * 有实现、有用例、全仓零调用者。这里从**帧**进、从**卡片的结构标志**出。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';

afterEach(() => {
  cleanup();
});

/** 帧的形状由协议定；这里只关心 `input` 有没有被投影看见。 */
function frame(seq: number, event: Record<string, unknown>): never {
  return { kind: 'event', runId: 'run-1', seq, event } as never;
}

function started(input: unknown): TranscriptState {
  return applyFrame(
    emptyTranscript(),
    frame(1, { type: 'tool.started', callId: 'c1', kind: 'other', name: 'Grep', input }),
  );
}

describe('入参摘要接到卡片上', () => {
  it('tool.started 的 input 进了行', () => {
    const state = started({ path: 'src/protocol', pattern: 'MAJOR_VERSION' });
    const row = state.rows[0];

    expect(row?.summary).toBe('src/protocol · MAJOR_VERSION');
  });

  it('卡片摆出摘要，且没有输出也能展开', () => {
    const state = started({ path: 'src/protocol', pattern: 'MAJOR_VERSION' });
    const row = state.rows[0];

    render(<ProcessCard row={row!} />);

    expect(
      document.querySelector('[data-process-summary]')?.getAttribute('data-process-summary'),
    ).toBe('src/protocol · MAJOR_VERSION');
    // 折叠区里是入参正文：还没有输出的工具，此前点开是空的。
    expect(document.querySelector('[data-process-toggle]')).not.toBeNull();
    expect(document.querySelector('[data-process-content]')?.textContent).toContain(
      'MAJOR_VERSION',
    );
  });

  it('后续的输出不覆盖摘要', () => {
    const first = started({ path: 'src', pattern: 'MAJOR' });
    // 输出走 `tool.progress`：`tool.finished` 在协议上没有正文字段。
    const next = applyFrame(
      first,
      frame(2, { type: 'tool.progress', callId: 'c1', text: '命中 3 处' }),
    );

    expect(next.rows[0]?.summary).toBe('src · MAJOR');
    expect(next.rows[0]?.preview).toContain('命中 3 处');
  });
});
