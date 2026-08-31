import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ProcessCard } from '@/ProcessCard.js';
import { TaskListCard as PluginTaskListCard, type TaskView } from '@topos/plugin-work/ui';
import type { ExecutionView } from '@topos/plugin-subagent/ui';
import { uiInlineText } from '@/ui-inline-text';
function TaskListCard(props: { rows: readonly TaskView[] }) {
  return <PluginTaskListCard {...props} services={{ inlineText: uiInlineText }} />;
}
function execution(state: ReturnType<typeof emptyTranscript>): ExecutionView | undefined {
  return state.rows.find((row) => row.id === '@topos/plugin-subagent:execution:child')
    ?.extensionData as ExecutionView | undefined;
}
import { TranscriptPane } from '@/AppTranscript.js';
import { applyFrame, emptyTranscript, type GuiRow } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function eventFrame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: 'r', seq, ts: seq, kind: 'event', event } as never;
}

const startedRoot = eventFrame(1, {
  type: 'subagent.started',
  id: 'root',
  expert: 'planner',
  mode: 'one-shot',
  task: '定方案',
});

const startedChild = eventFrame(2, {
  type: 'subagent.started',
  id: 'child',
  parentId: 'root',
  expert: 'researcher',
  mode: 'one-shot',
  task: '查端点',
});

const statusFrame = eventFrame(3, {
  type: 'subagent.status',
  id: 'placeholder',
  status: 'running',
});

describe('子代理投影', () => {
  it('子代理按 parentId 挂树，interrupted 不是 failed', () => {
    let state = applyFrame(emptyTranscript(), startedRoot);
    state = applyFrame(state, startedChild); // parentId: root
    state = applyFrame(state, {
      ...statusFrame,
      event: { type: 'subagent.status', id: 'child', status: 'interrupted' },
    } as never);
    expect(execution(state)?.parentId).toBe('root');
    expect(execution(state)?.status).toBe('interrupted');
  });

  it('started 写入 name=expert、preview=task', () => {
    const state = applyFrame(emptyTranscript(), startedChild);
    const row = execution(state);
    expect(row?.name).toBe('researcher');
    expect(row?.preview).toBe('查端点');
  });

  it('report 写入 preview=summary 与 locator', () => {
    let state = applyFrame(emptyTranscript(), startedChild);
    state = applyFrame(
      state,
      eventFrame(4, {
        type: 'subagent.report',
        id: 'child',
        status: 'completed',
        summary: '结论：三处调用点',
        locator: 'sha256:9f2b',
      }),
    );
    const row = execution(state);
    expect(row?.preview).toBe('结论：三处调用点');
    expect(row?.locator).toBe('sha256:9f2b');
  });
});

function headChildHosting(head: Element, slot: Element): Element | undefined {
  return Array.from(head.children).find((child) => child === slot || child.contains(slot));
}

describe('过程卡片', () => {
  it('折叠头的图标与标题分槽并列，不被裹进同一层', () => {
    render(
      <ProcessCard row={{ id: 'th', kind: 'think', seq: 1, frozen: false, text: 'plan first' }} />,
    );
    const head = document.querySelector('[data-process-toggle]');
    expect(head).not.toBeNull();
    const icon = head?.querySelector('[data-process-icon]');
    const title = head?.querySelector('[data-process-title]');
    expect(icon).not.toBeNull();
    expect(title).not.toBeNull();
    expect(icon?.querySelector('svg')).not.toBeNull();
    expect(headChildHosting(head as Element, icon as Element)).not.toBe(
      headChildHosting(head as Element, title as Element),
    );
  });
});

const toolRow: GuiRow = {
  id: 'c1',
  kind: 'tool',
  callId: 'c1',
  seq: 1,
  frozen: false,
  name: 'Write',
  preview: '- 一\n- 二\n\n```sh\nls\n```',
};

describe('过程卡片的名字', () => {
  it('认得的工具名换成中文名', () => {
    render(<ProcessCard row={{ ...toolRow, name: 'ask_user' }} />);
    expect(document.querySelector('[data-process-title]')?.getAttribute('data-process-title')).toBe(
      '向用户提问',
    );
  });

  it('认不出的工具名原样显示，不硬造', () => {
    render(<ProcessCard row={{ ...toolRow, name: 'zoink_frobnicate' }} />);
    expect(document.querySelector('[data-process-title]')?.getAttribute('data-process-title')).toBe(
      'zoink_frobnicate',
    );
  });
});

describe('过程卡片详情走 markdown', () => {
  it('工具输出里的列表与代码块解析成结构，不是一坨纯文本', () => {
    render(<ProcessCard row={toolRow} />);
    expect(document.querySelectorAll('[data-process-content] li')).toHaveLength(2);
    expect(document.querySelector('[data-process-content] pre code')).not.toBeNull();
  });

  it('入参那一行不进渲染器，照旧一行字', () => {
    render(<ProcessCard row={{ ...toolRow, detailKind: 'plain' }} />);
    expect(document.querySelectorAll('[data-process-content] li')).toHaveLength(0);
    expect(document.querySelector('[data-process-content] pre code')).toBeNull();
  });

  it('执行命令的终端输出不当链接解析', () => {
    render(
      <ProcessCard
        row={{
          ...toolRow,
          name: 'Bash',
          preview: 'curl -I https://127.0.0.1:8080 200',
        }}
      />,
    );
    expect(
      document.querySelector('[data-process-detail]')?.getAttribute('data-process-detail'),
    ).toBe('plain');
    expect(document.querySelector('[data-process-content] a')).toBeNull();
  });

  it('Bash 输出进转录时标明 plain，不让渲染层事后再猜', () => {
    const state = applyFrame(
      emptyTranscript(),
      eventFrame(1, {
        type: 'tool.started',
        callId: 'c1',
        name: 'Bash',
        text: 'curl 200',
      }),
    );
    expect(state.rows[0]?.detailKind).toBe('plain');
  });
});

const taskRows: readonly TaskView[] = [
  {
    id: 'task-t1',
    workId: 't1',

    frozen: false,
    preview: '注册插件',
    status: 'in_progress',
  },
  { id: 'task-t2', workId: 't2', frozen: true, preview: '写测试', status: 'done' },
];

describe('任务卡真实接线', () => {
  it('转录里连着的任务行归到同一张任务列表卡', () => {
    render(
      <TranscriptPane
        transcript={applyFrame(
          emptyTranscript(),
          eventFrame(1, {
            type: 'work.delta',
            added: taskRows.map((row) => ({
              id: row.workId,
              title: row.preview,
              status: row.status,
              scope: 'session',
              assignee: 'self',
            })),
          }),
        )}
        session={undefined}
      />,
    );
    expect(document.querySelectorAll('[data-task-list]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-task-list] [data-row="task"]')).toHaveLength(2);
  });
  it('标题里的 @skill / @expert 画成 mention 芯片，不是原文', () => {
    render(
      <TaskListCard
        rows={[
          {
            id: 'task-s1',
            workId: 's1',

            frozen: false,
            preview: '@skill{grill-me} 做一个地铁牌',
            status: 'todo',
          },
          {
            id: 'task-e1',
            workId: 'e1',

            frozen: false,
            preview: '@expert{writer} 华为调研',
            status: 'todo',
          },
        ]}
      />,
    );
    expect(
      document.querySelector(
        '[data-task="task-s1"] [data-mention-kind="skill"][data-mention-id="grill-me"]',
      ),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '[data-task="task-e1"] [data-mention-kind="expert"][data-mention-id="writer"]',
      ),
    ).not.toBeNull();
  });
});
