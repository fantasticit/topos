/**
 * 活动聚合只压缩连续片段的视觉密度，不能改写转录顺序。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { TranscriptPane } from '@/AppTranscript.js';
import type { GuiRow, TranscriptState } from '@/transcript-model.js';

afterEach(cleanup);

function stateOf(rows: readonly GuiRow[]): TranscriptState {
  return { lastSeq: rows.at(-1)?.seq ?? 0, seen: new Set<string>(), rows };
}

function tool(id: string, seq: number, patch: Partial<GuiRow> = {}): GuiRow {
  return {
    id,
    kind: 'tool',
    callId: id,
    name: 'Read',
    frozen: true,
    seq,
    status: 'completed',
    ...patch,
  };
}

describe('连续活动片段', () => {
  it('相邻的思考与工具只形成一个活动组，展开后的顺序与事件顺序一致', async () => {
    const user = userEvent.setup();
    render(
      <TranscriptPane
        transcript={stateOf([
          { id: 'think-1', kind: 'think', frozen: true, seq: 1, text: '先检查资料' },
          tool('tool-1', 2),
          tool('tool-2', 3),
        ])}
        session={undefined}
      />,
    );

    const group = document.querySelector('[data-activity-group]');
    expect(document.querySelectorAll('[data-activity-group]')).toHaveLength(1);
    await user.click(group?.querySelector('[data-activity-toggle]') as HTMLElement);
    expect(
      [...(group?.querySelectorAll('[data-row]') ?? [])].map((node) =>
        node.getAttribute('data-row'),
      ),
    ).toEqual(['think', 'tool', 'tool']);
  });

  it('助手正文会切断片段，后续工具不能并回前面的组', () => {
    render(
      <TranscriptPane
        transcript={stateOf([
          tool('tool-1', 1),
          tool('tool-2', 2),
          { id: 'text-1', kind: 'text', frozen: true, seq: 3, text: '阶段结论' },
          tool('tool-3', 4),
          tool('tool-4', 5),
        ])}
        session={undefined}
      />,
    );

    expect(document.querySelectorAll('[data-activity-group]')).toHaveLength(2);
  });

  it('失败活动保持独立，并切断前后两个连续片段', () => {
    render(
      <TranscriptPane
        transcript={stateOf([
          tool('tool-1', 1),
          tool('tool-2', 2),
          tool('tool-failed', 3, { status: 'failed', preview: '无法读取' }),
          tool('tool-3', 4),
          tool('tool-4', 5),
        ])}
        session={undefined}
      />,
    );

    const failed = document.querySelector('[data-call-id="tool-failed"]');
    expect(document.querySelectorAll('[data-activity-group]')).toHaveLength(2);
    expect(failed?.closest('[data-activity-group]')).toBeNull();
  });

  it.each([
    ['运行中', { frozen: false, status: 'running' }],
    ['已完成', { frozen: true, status: 'completed' }],
  ] as const)('只有一项且%s时直接显示活动，不增加收起层', (_label, patch) => {
    render(
      <TranscriptPane transcript={stateOf([tool('tool-single', 1, patch)])} session={undefined} />,
    );

    expect(document.querySelector('[data-activity-group]')).toBeNull();
    expect(document.querySelector('[data-call-id="tool-single"]')).not.toBeNull();
  });

  it('运行中的多项活动全部直接展示，并切断前后的已完成活动组', () => {
    render(
      <TranscriptPane
        transcript={stateOf([
          tool('tool-done-1', 1),
          tool('tool-done-2', 2),
          tool('tool-running-1', 3, { frozen: false, status: 'running' }),
          tool('tool-running-2', 4, { frozen: false, status: 'running' }),
          tool('tool-done-3', 5),
          tool('tool-done-4', 6),
        ])}
        session={undefined}
      />,
    );

    expect(document.querySelectorAll('[data-activity-group]')).toHaveLength(2);
    expect(document.querySelector('[data-activity-state="active"]')).toBeNull();
    for (const id of ['tool-running-1', 'tool-running-2']) {
      const activity = document.querySelector(`[data-call-id="${id}"]`);
      expect(activity).not.toBeNull();
      expect(activity?.closest('[data-activity-group]')).toBeNull();
    }
  });
});
