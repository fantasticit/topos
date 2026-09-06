/**
 * 转录给可导航的行带上锚点（`data-dock-target`）。**行级，不是卡级**：
 * 见 `openspec/changes/topos-active-dock/design.md` D4。
 *
 * `TaskListCard` 把成段的 `task` 行聚合成一张清单卡、`TeamBoard` 把成段的
 * `member` 行聚合成一张团队卡——锚点必须挂在**每一行自己渲染出来的节点**上，
 * 不能挂在聚合卡上，否则同一张卡里的每一行都会滚到同一处，面板的逐行导航
 * 当场失效（3.4 的变异检验就是钉这一条）。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { emptyBoard } from '@/features/conversation/model/activity/team-board-data.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { TeamBoard } from '@/features/conversation/ui/activity/TeamBoard.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';
import { TaskListCard } from '@/features/conversation/ui/transcript/TaskListCard.js';

afterEach(cleanup);

describe('同一张清单卡里的多条工作项行，各自查得到自己的锚点', () => {
  it('两条未完成的工作项行按各自的行标识查到两个不同的节点', () => {
    const rows: readonly GuiRow[] = [
      { id: 'task-w1', kind: 'task', seq: 1, frozen: false, preview: '第一项', status: 'todo' },
      {
        id: 'task-w2',
        kind: 'task',
        seq: 1,
        frozen: false,
        preview: '第二项',
        status: 'in_progress',
      },
    ];
    render(<TaskListCard rows={rows} />);

    const first = document.querySelector('[data-dock-target="task-w1"]');
    const second = document.querySelector('[data-dock-target="task-w2"]');
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first).not.toBe(second);
  });
});

describe('团队卡内的 member 行按标识查得到', () => {
  it('成员卡带着自己那一行的锚点', () => {
    const rows: readonly GuiRow[] = [
      {
        id: 'member-a1',
        kind: 'member',
        seq: 1,
        frozen: false,
        name: '侦查手',
        expert: 'researcher',
        status: 'running',
      },
    ];
    render(<TeamBoard rows={rows} board={emptyBoard()} />);

    expect(document.querySelector('[data-dock-target="member-a1"]')).not.toBeNull();
  });

  it('两位成员各自查得到自己的锚点，不是同一个节点', () => {
    const rows: readonly GuiRow[] = [
      {
        id: 'member-a1',
        kind: 'member',
        seq: 1,
        frozen: false,
        name: '侦查手',
        expert: 'researcher',
        status: 'running',
      },
      {
        id: 'member-a2',
        kind: 'member',
        seq: 2,
        frozen: false,
        name: '撰稿手',
        expert: 'writer',
        status: 'running',
      },
    ];
    render(<TeamBoard rows={rows} board={emptyBoard()} />);

    const first = document.querySelector('[data-dock-target="member-a1"]');
    const second = document.querySelector('[data-dock-target="member-a2"]');
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first).not.toBe(second);
  });
});

describe('subagent / workflow 行走 ProcessCard，同样带着自己的锚点', () => {
  it('子代理行带 data-dock-target', () => {
    render(
      <ProcessCard
        row={{
          id: 'subagent-child',
          kind: 'subagent',
          seq: 1,
          frozen: false,
          name: 'researcher',
          preview: '查端点',
          status: 'running',
        }}
      />,
    );
    expect(document.querySelector('[data-dock-target="subagent-child"]')).not.toBeNull();
  });

  it('流程行带 data-dock-target', () => {
    render(
      <ProcessCard
        row={{
          id: 'workflow-1',
          kind: 'workflow',
          seq: 1,
          frozen: false,
          name: '发布流程',
          status: 'running',
        }}
      />,
    );
    expect(document.querySelector('[data-dock-target="workflow-1"]')).not.toBeNull();
  });

  it('不属于活跃四类的行（如 tool）不带这个属性——面板本来就不会导航到它', () => {
    render(
      <ProcessCard
        row={{
          id: 'c1',
          kind: 'tool',
          callId: 'c1',
          seq: 1,
          frozen: false,
          name: 'Read',
          preview: '读取文件',
        }}
      />,
    );
    expect(document.querySelector('[data-dock-target]')).toBeNull();
  });
});
