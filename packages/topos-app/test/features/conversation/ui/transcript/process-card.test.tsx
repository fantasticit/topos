import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';
import { TaskListCard } from '@/features/conversation/ui/transcript/TaskListCard.js';
import { PROCESS_KIND_LABELS } from '@/shared/lib/process-names.js';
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

const subagentRow: GuiRow = {
  id: 'subagent-child',
  kind: 'subagent',
  seq: 1,
  frozen: false,
  name: 'researcher',
  preview: 'inspect',
  status: 'running',
};

describe('子代理投影', () => {
  it('子代理按 parentId 挂树，interrupted 不是 failed', () => {
    let state = applyFrame(emptyTranscript(), startedRoot);
    state = applyFrame(state, startedChild); // parentId: root
    state = applyFrame(state, {
      ...statusFrame,
      event: { type: 'subagent.status', id: 'child', status: 'interrupted' },
    } as never);
    expect(state.rows.find((row) => row.id === 'subagent-child')?.parentId).toBe('root');
    expect(state.rows.find((row) => row.id === 'subagent-child')?.status).toBe('interrupted');
  });

  it('started 写入 name=expert、preview=task', () => {
    const state = applyFrame(emptyTranscript(), startedChild);
    const row = state.rows.find((item) => item.id === 'subagent-child');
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
    const row = state.rows.find((item) => item.id === 'subagent-child');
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

  it('过程区按 kind 分卡，子代理摆预制专家的中文名', () => {
    render(<ProcessCard row={subagentRow} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-status')).toBe(
      'running',
    );
    const title = document.querySelector('[data-process-title]');
    expect(title?.getAttribute('data-process-title')).toBe('课题研究员');
  });

  it('用户自己写的专家原样显示标识——硬造中文名比露出标识更糟', () => {
    render(<ProcessCard row={{ ...subagentRow, name: 'sre-oncall' }} />);
    const title = document.querySelector('[data-process-title]');
    expect(title?.getAttribute('data-process-title')).toBe('sre-oncall');
  });

  /**
   * **缺专家名时标题退到类别词。**
   *
   * 这一条原先断言的是「标题回退到 `preview`」，理由是"别把唯一正文藏进空折叠区"。
   * 那条理由**已经不成立**：正文另有落点（摘要行或折叠区，见下面两条），标题不必再兼职。
   *
   * 而它继续兼职是有代价的：历史会话里那条 `subagent.report` 的正文是**进模型上下文
   * 的全文**（包裹说明 + 结论），写进 `preview` 之后再当标题，卡头就是一整段报告。
   * 标题回答的是"叫什么"，而一份报告不是一个名字。
   */
  it('缺专家名时标题退到类别词', () => {
    render(<ProcessCard row={{ ...subagentRow, name: undefined }} />);
    const title = document.querySelector('[data-process-title]');

    expect(title?.getAttribute('data-process-title')).toBe(PROCESS_KIND_LABELS.subagent);
  });

  /**
   * **正文摆在哪儿，看这一行说不说得出自己领的活。**
   *
   * `workTitle` 只由 `subagent.started` 写下，它在就说明这一行是实时那条链上来的，
   * `preview` 是它领的任务或那句裸结论——摆进摘要行，卡片收起来也说得出它在做什么。
   *
   * 摘要与正文逐字相同，因此**不给箭头**：一个点开是刚读过那句话的交互比没有交互糟。
   * （原先这里断的是 `document.querySelector('details')`，而 `ProcessShell` 根本不渲染
   * `<details>`——那条断言恒真，什么都没守住。）
   */
  it('实时那条链上，正文落在摘要行，且不给一个骗人的箭头', () => {
    render(<ProcessCard row={{ ...subagentRow, name: undefined, workTitle: '查端点' }} />);

    expect(
      document.querySelector('[data-process-summary]')?.getAttribute('data-process-summary'),
    ).toBe('inspect');
    expect(document.querySelector('[data-process-toggle]')).toBeNull();
  });

  /**
   * **历史那条链上不摆摘要行。**
   *
   * 没有 `workTitle` 就说明这一行是从日志里那条 `subagent.report` 投影出来的，
   * `preview` 是含包裹说明的报告全文——首行那句包裹说明裹着一个不透明的子代理标识，
   * 而它短到一个字都截不掉。摆上去等于让屏幕上常驻一串标识，`process-names.ts` 那条
   * 裁决（"退路为什么不是行标识"）禁的正是这件事。
   *
   * **正文一个字没丢**：它改由折叠区收着，箭头因此反而出现了——用户主动点开才读到，
   * 且读到的是模型当初看到的那段原文。
   */
  it('历史那条链上不摆摘要行，正文改由折叠区收着', () => {
    render(<ProcessCard row={{ ...subagentRow, name: undefined }} />);

    expect(document.querySelector('[data-process-summary]')).toBeNull();
    expect(document.querySelector('[data-process-toggle]')).not.toBeNull();
  });

  /*
   * **这条原先要求的正是那个 bug**：它断言退路是行标识（`subagent-child`）。
   * 而子代理标识按协议是不透明串（`protocol/subagent.ts` 明说不得从中解析出名称），
   * 摆到屏幕上用户读到的是「1391874d-6d2c-…」——一行里没有一个字是给他的，
   * 与「任务列表 cmsk-research → in_progress」是同一款毛病。退路改成类别词。
   */
  it('专家名和 preview 都缺时标题退到类别词，绝不摆行标识', () => {
    render(
      <ProcessCard
        row={{ ...subagentRow, name: undefined, preview: undefined, id: 'subagent-child' }}
      />,
    );
    const title = document
      .querySelector('[data-process-title]')
      ?.getAttribute('data-process-title');

    expect(title).toBe(PROCESS_KIND_LABELS.subagent);
    expect(title?.includes('subagent-child')).toBe(false);
    // 标题已经是那个词了，标签就不再说第二遍。
    expect(document.querySelector('[data-process-tag]')).toBeNull();
  });

  it('interrupted 与 failed 分值', () => {
    const { unmount } = render(<ProcessCard row={{ ...subagentRow, status: 'interrupted' }} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-status')).toBe(
      'interrupted',
    );
    unmount();
    render(<ProcessCard row={{ ...subagentRow, status: 'failed' }} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-status')).toBe(
      'failed',
    );
  });

  it('有 locator 才渲染打开资料库入口', () => {
    const onOpenLibrary = vi.fn();
    render(
      <ProcessCard
        row={{ ...subagentRow, locator: 'sha256:9f2b' }}
        onOpenLibrary={onOpenLibrary}
      />,
    );
    const open = document.querySelector('[data-open-library]');
    expect(open).not.toBeNull();
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-locator')).toBe(
      'sha256:9f2b',
    );
    fireEvent.click(open as HTMLElement);
    expect(onOpenLibrary).toHaveBeenCalledTimes(1);
  });

  it('没有 locator 不装成可点', () => {
    render(<ProcessCard row={subagentRow} onOpenLibrary={() => undefined} />);
    expect(document.querySelector('[data-open-library]')).toBeNull();
    expect(
      document.querySelector('[data-row="subagent"]')?.getAttribute('data-locator'),
    ).toBeNull();
  });

  it('子卡带 data-parent，不解析 id', () => {
    render(<ProcessCard row={{ ...subagentRow, parentId: 'root' }} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-parent')).toBe(
      'root',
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

/**
 * 折叠那几条要一张**真的有东西可展开**的卡。
 *
 * `subagentRow` 的正文只有一行，而那一行现在已经由标题栏的摘要摆出来了
 * （`ProcessCard.processSummary`）——`hasDetail` 因此判它不可展开，连折叠头都不是
 * 按钮。那不是这几条要测的性质：它们测的是折叠**机制**（默认开合、各卡各管各的），
 * 载体得先满足"有内容"这个前提。多给一行就够。
 */
const roomyRow: GuiRow = { ...subagentRow, preview: '第一行\n第二行' };

describe('过程卡片可折叠', () => {
  it('运行中的默认展开，点头部就收起', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<ProcessCard row={roomyRow} />);
    expect(document.querySelector('[data-process-content]')).not.toBeNull();
    await user.click(document.querySelector('[data-process-toggle]') as HTMLElement);
    expect(document.querySelector('[data-process-content]')).toBeNull();
  });

  it('已完成的默认收起，点头部才展开', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<ProcessCard row={{ ...roomyRow, status: 'completed', frozen: true }} />);
    expect(document.querySelector('[data-process-content]')).toBeNull();
    await user.click(document.querySelector('[data-process-toggle]') as HTMLElement);
    expect(document.querySelector('[data-process-content]')).not.toBeNull();
  });

  it('折叠状态各卡片各管各的，不是一个全局开关', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(
      <>
        <ProcessCard row={{ ...roomyRow, id: 'subagent-a', parentId: 'a' }} />
        <ProcessCard row={{ ...roomyRow, id: 'subagent-b', parentId: 'b' }} />
      </>,
    );
    const first = document.querySelector('[data-parent="a"]');
    const second = document.querySelector('[data-parent="b"]');
    await user.click(first?.querySelector('[data-process-toggle]') as HTMLElement);
    expect(first?.querySelector('[data-process-content]')).toBeNull();
    expect(second?.querySelector('[data-process-content]')).not.toBeNull();
  });
});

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

const taskRows: readonly GuiRow[] = [
  {
    id: 'task-t1',
    kind: 'task',
    seq: 1,
    frozen: false,
    preview: '注册插件',
    status: 'in_progress',
  },
  { id: 'task-t2', kind: 'task', seq: 1, frozen: true, preview: '写测试', status: 'done' },
];

describe('任务列表卡片', () => {
  it('多条任务归到同一张卡，每项一行', () => {
    render(<TaskListCard rows={taskRows} />);
    expect(document.querySelectorAll('[data-task-list]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-task-list] [data-row="task"]')).toHaveLength(2);
  });

  it('还有在跑的就展开，全干完了默认收起', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { unmount } = render(<TaskListCard rows={taskRows} />);
    expect(document.querySelector('[data-process-content]')).not.toBeNull();
    unmount();
    render(<TaskListCard rows={[taskRows[1] as GuiRow]} />);
    expect(document.querySelector('[data-process-content]')).toBeNull();
    await user.click(document.querySelector('[data-process-toggle]') as HTMLElement);
    expect(document.querySelectorAll('[data-task-list] [data-row="task"]')).toHaveLength(1);
  });

  it('每一项保留焦点标记与状态', () => {
    render(<TaskListCard rows={[{ ...(taskRows[0] as GuiRow), focused: true }]} />);
    const item = document.querySelector('[data-row="task"]');
    expect(item?.getAttribute('data-work-focus')).toBe('true');
    expect(item?.getAttribute('data-status')).toBe('in_progress');
  });

  it('转录里连着的任务行归到同一张任务列表卡', () => {
    render(
      <TranscriptPane
        transcript={{ rows: taskRows, lastSeq: 1, seen: new Set<string>() }}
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
            kind: 'task',
            seq: 1,
            frozen: false,
            preview: '@skill{grill-me} 做一个地铁牌',
            status: 'todo',
          },
          {
            id: 'task-e1',
            kind: 'task',
            seq: 1,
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
