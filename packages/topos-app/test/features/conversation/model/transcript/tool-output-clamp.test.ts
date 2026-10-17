/**
 * **截了要说截了。**
 *
 * 用户实测原话：「接入的 agent 的执行内容，应该是内容被截断了，导致看起来不对。」
 * 屏幕上那句是 `The file … has been updated successfully. (file state is current in
 * your context`——**断在没闭合的左括号上**，正好 200 个字符，一个字都不交代。
 *
 * 这一组守的是行为：留头也留尾、中间留可见记号、行上报得出省了多少、没截时不说话。
 */
import { describe, expect, it } from 'vitest';
import { createServerJournal, type AgentEvent } from '@topos/core/protocol';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { OUTPUT_LIMIT } from '@/features/conversation/model/transcript/tool-output.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

const REAL_RECEIPT =
  'The file /Users/somebody/code/project/.worktrees/feature-branch/openspec/changes/shape-3d-effects/tasks.md has been updated successfully. (file state is current in your context — no need to Read it back)';

function fold(events: readonly AgentEvent[]): TranscriptState {
  const journal = createServerJournal({ runId: 'turn' });
  return events.reduce(
    (state, event) => applyFrame(state, journal.event(event)),
    emptyTranscript(),
  );
}

function toolRow(state: TranscriptState) {
  return state.rows.find((row) => row.kind === 'tool');
}

describe('工具输出的截断', () => {
  it('短输出一个字不动，也不挂"省略了多少"那一格', () => {
    const row = toolRow(
      fold([
        { type: 'tool.started', callId: 'c1', name: 'Edit', kind: 'write', input: {} },
        { type: 'tool.progress', callId: 'c1', text: '好了' },
      ]),
    );

    expect(row?.preview).toBe('好了');
    expect(row?.previewOmitted).toBeUndefined();
  });

  it('长输出留头也留尾，末句结论不再被砍掉，并报得出省了多少字符', () => {
    const row = toolRow(
      fold([
        { type: 'tool.started', callId: 'c1', name: 'Edit', kind: 'write', input: {} },
        { type: 'tool.progress', callId: 'c1', text: REAL_RECEIPT },
      ]),
    );

    expect(REAL_RECEIPT.length).toBeGreaterThan(OUTPUT_LIMIT);
    // 上限逐字节成立：记号本身也算在这 200 个字符里。
    expect(row?.preview).toHaveLength(OUTPUT_LIMIT);
    expect(row?.previewOmitted).toBeGreaterThan(0);
    expect(row?.previewOmitted).toBeLessThan(REAL_RECEIPT.length);
    // 头一句说的是"对哪个文件做了什么"，末一句说的是"成了还是砸了"，两端都要在。
    expect(row?.preview?.startsWith('The file /Users/somebody/code/project/')).toBe(true);
    expect(row?.preview?.endsWith('no need to Read it back)')).toBe(true);
    // 中间那一段折掉的地方留了可见记号，正文不再"断在半句话上"。
    expect(row?.preview?.includes('…')).toBe(true);
  });

  it('流式续写不会把省略记号越堆越多，省略数一路累加', () => {
    const chunk = 'x'.repeat(300);
    const row = toolRow(
      fold([
        { type: 'tool.started', callId: 'c1', name: 'Bash', kind: 'exec', input: {} },
        { type: 'tool.progress', callId: 'c1', text: chunk },
        { type: 'tool.progress', callId: 'c1', text: `${chunk}TAIL_MARK` },
      ]),
    );

    expect(row?.preview?.match(/…/gu)).toHaveLength(1);
    expect(row?.preview?.endsWith('TAIL_MARK')).toBe(true);
    expect(row?.preview).toHaveLength(OUTPUT_LIMIT);
    expect(row?.previewOmitted).toBeGreaterThan(300);
  });
});
