import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ActiveDock } from '@topos/plugin-work/ui';
import { TranscriptPane } from '@/AppTranscript.js';
import { applyFrame, emptyTranscript } from '@/transcript-model.js';

afterEach(cleanup);
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1600 });
});

function identityOf(root: ParentNode, selector: string) {
  const card = root.querySelector(selector);
  return {
    tone: card?.getAttribute('data-tone') ?? null,
    icon: card?.querySelector('[data-agent-icon]')?.getAttribute('data-agent-icon') ?? null,
  };
}

function compare(events: readonly Record<string, unknown>[], selectors: readonly string[]) {
  const transcript = events.reduce(
    (state, event, index) =>
      applyFrame(state, {
        v: 1,
        runId: 'r',
        seq: index + 1,
        ts: index + 1,
        kind: 'event',
        event,
      } as never),
    emptyTranscript(),
  );
  const card = render(<TranscriptPane transcript={transcript} session={undefined} />);
  const expected = selectors.map((selector) => identityOf(card.container, selector));
  card.unmount();
  const dock = render(<ActiveDock rows={transcript.rows} />);
  transcript.rows.forEach((row, index) => {
    expect(expected[index]?.tone).not.toBeNull();
    expect(identityOf(dock.container, `[data-dock-row=${JSON.stringify(row.id)}]`)).toEqual(
      expected[index],
    );
  });
  return expected;
}

it('内置专家通过同一投影元数据提供卡片和活动面板身份', () => {
  compare(
    [{ type: 'subagent.started', id: 'a', expert: 'researcher', task: '调研' }],
    ['[data-row="subagent"]'],
  );
});
it('未知专家仍按自己的标识生成一致身份', () => {
  compare(
    [{ type: 'subagent.started', id: 'a', expert: 'sre-oncall', task: '值班' }],
    ['[data-row="subagent"]'],
  );
});
it('不同成员保留各自身份，活动面板不按固定成员类别覆盖', () => {
  const identities = compare(
    [
      {
        type: 'member.started',
        member: '侦查手',
        expert: 'researcher',
        workItemId: 'a',
        task: '调查',
      },
      {
        type: 'member.started',
        member: '拆解手',
        expert: 'planner',
        workItemId: 'b',
        task: '规划',
      },
    ],
    ['[data-member-name="侦查手"]', '[data-member-name="拆解手"]'],
  );
  expect(identities[0]).not.toEqual(identities[1]);
});
it('工作流由真实工作项事实呈现，活动面板复用工作项公开身份', () => {
  compare(
    [
      {
        type: 'work.delta',
        added: [
          {
            id: 'workflow-1',
            title: '发布流程',
            status: 'in_progress',
            scope: 'session',
            assignee: 'self',
            origin: { kind: 'workflow', id: 'release' },
          },
        ],
      },
    ],
    ['[data-task-list]'],
  );
});
