/**
 * 每项活动直接可访问，完成状态变化不能增加折叠层或改写顺序。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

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

describe('连续活动逐条呈现', () => {
  it('无需展开分组即可访问每项活动，展开一项不会改变其他项', async () => {
    const user = userEvent.setup();
    render(
      <TranscriptPane
        transcript={stateOf([
          { id: 'think-1', kind: 'think', frozen: true, seq: 1, text: '先检查资料' },
          tool('tool-1', 2, { preview: '第一份输出' }),
          tool('tool-2', 3, { preview: '第二份输出' }),
        ])}
        session={undefined}
      />,
    );
    const rows = [...document.querySelectorAll('[data-process-open]')];
    expect(rows.map((node) => node.getAttribute('data-row'))).toEqual(['think', 'tool', 'tool']);
    const first = document.querySelector('[data-call-id="tool-1"]') as HTMLElement;
    const second = document.querySelector('[data-call-id="tool-2"]') as HTMLElement;
    await user.click(first.querySelector('[data-process-toggle]') as HTMLElement);
    expect(first.querySelector('[data-process-content]')).not.toBeNull();
    expect(second.querySelector('[data-process-content]')).toBeNull();
    await user.click(second.querySelector('[data-process-toggle]') as HTMLElement);
    expect(first.querySelector('[data-process-content]')).not.toBeNull();
    expect(second.querySelector('[data-process-content]')).not.toBeNull();
  });
  it('运行完成后仍保留原位置与用户展开的详情，失败活动同样可访问', async () => {
    const user = userEvent.setup();
    const rows = [
      tool('first', 1, { preview: '检查结果' }),
      tool('running', 2, { frozen: false, status: 'running', preview: '执行记录' }),
      tool('failed', 3, { status: 'failed', reason: '无法读取' }),
      tool('last', 4),
    ];
    const view = render(<TranscriptPane transcript={stateOf(rows)} session={undefined} />);
    await user.click(
      document.querySelector('[data-call-id="first"] [data-process-toggle]') as HTMLElement,
    );
    view.rerender(
      <TranscriptPane
        transcript={stateOf(
          rows.map((row) =>
            row.id === 'running' ? { ...row, frozen: true, status: 'completed' } : row,
          ),
        )}
        session={undefined}
      />,
    );
    expect(
      [...document.querySelectorAll('[data-call-id]')].map((node) =>
        node.getAttribute('data-call-id'),
      ),
    ).toEqual(['first', 'running', 'failed', 'last']);
    expect(document.querySelector('[data-call-id="first"] [data-process-content]')).not.toBeNull();
    await user.click(
      document.querySelector('[data-call-id="failed"] [data-process-toggle]') as HTMLElement,
    );
    expect(
      document.querySelector('[data-call-id="failed"] [data-process-detail="reason"]'),
    ).not.toBeNull();
  });
});
