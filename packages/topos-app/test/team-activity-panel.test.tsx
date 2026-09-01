/**
 * 团队活动面板**本体**的用例（`topos-team-orchestration` 二期，tasks.md 第 6~8 节）。
 *
 * 派生层已经在 `team-activity-data.test.ts` 里钉死，这里只管面板自己那几件事：
 * 双形态的分叉、短号与标题同现（D8）、悬停高亮整条依赖链、点击固定并出详情、
 * 点一下滚到转录对应行、折叠 / 展开。
 *
 * **一条文案与颜色都不断**（`topos/no-presentation-assertion`）：判据全部落在
 * `data-*` 与结构上。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveDock } from '@/ActiveDock.js';
import type { SummonCard } from '@/summon-catalog.js';
import type { SummonPort } from '@/use-summon.js';
import type { TeamBoardData } from '@/team-board-data.js';
import type { GuiRow } from '@/transcript-model.js';
import type { WorkItemView } from '@topos/core/protocol';

const WIDE_VIEWPORT = 1600;
const NARROW_VIEWPORT = 800;

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
}

beforeEach(() => {
  setViewportWidth(WIDE_VIEWPORT);
});

afterEach(cleanup);

const TEAM: SummonCard = {
  kind: 'team',
  id: 'research-team',
  lead: 'chief-editor',
  displayName: '研究小组',
  members: ['chief-editor', 'researcher', 'reviewer'],
  skills: [],
  source: 'package',
  people: {
    'chief-editor': { displayName: '沈砚', profession: '研究主编', role: 'leader' },
    researcher: { displayName: '林澈', profession: '课题研究员', role: 'member' },
    reviewer: { displayName: '周稚', profession: '草稿审稿人', role: 'member' },
  },
};

function item(overrides: Partial<WorkItemView> & { id: string }): WorkItemView {
  return {
    title: `工作项 ${overrides.id}`,
    status: 'pending',
    scope: 'session',
    assignee: 'topos.team.member',
    ...overrides,
  };
}

const TREE: readonly WorkItemView[] = [
  item({ id: 'w1', title: '收集竞品端点', status: 'in_progress', assigneeRef: 'researcher' }),
  item({ id: 'w2', title: '整理访谈记录', status: 'done', assigneeRef: 'researcher' }),
  item({
    id: 'w3',
    title: '复核结论',
    status: 'blocked',
    assigneeRef: 'reviewer',
    dependsOn: ['w1'],
    blocked: { kind: 'awaiting-dependency', ref: 'w1' },
  }),
];

function summonPort(overrides: Partial<SummonPort> = {}): SummonPort {
  return {
    experts: [],
    teams: [TEAM],
    summoned: { kind: 'team', id: 'research-team' },
    ...overrides,
  };
}

const BOARD: TeamBoardData = {
  topics: ['w1'],
  entries: [{ seq: 1, by: 'researcher', topic: 'w1', content: '端点清单', at: 1 }],
  cursor: {},
};

const runningTask: GuiRow = {
  id: 'task-1',
  kind: 'task',
  seq: 1,
  frozen: false,
  preview: '注册插件',
  status: 'in_progress',
};

function renderTeamPanel(
  props: {
    tree?: readonly WorkItemView[];
    summon?: SummonPort;
    board?: TeamBoardData;
    rows?: readonly GuiRow[];
  } = {},
) {
  return render(
    <ActiveDock
      rows={props.rows ?? []}
      tree={props.tree ?? TREE}
      summon={props.summon ?? summonPort()}
      board={props.board ?? BOARD}
    />,
  );
}

describe('双形态：接缝在 ActiveDock', () => {
  it('这一段带着团队时走团队活动面板', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-team-activity]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).toBeNull();
  });

  it('没带团队时走原来那条通用面板，一条团队标记都不出现', () => {
    render(<ActiveDock rows={[runningTask]} />);
    expect(document.querySelector('[data-team-activity]')).toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();
  });

  it('带的是一位专家而不是团队时同样走通用面板', () => {
    render(
      <ActiveDock
        rows={[runningTask]}
        summon={summonPort({ summoned: { kind: 'expert', id: 'researcher' } })}
      />,
    );
    expect(document.querySelector('[data-team-activity]')).toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();
  });

  /**
   * 目录还没拉回来的那一帧是**真实存在**的：`useSummon` 先报 `summoned`，
   * 团队清单晚一步到。那时认不出这个团，退回通用面板而不是画一块空板。
   */
  it('带着的那个团不在目录里时退回通用面板', () => {
    render(
      <ActiveDock
        rows={[runningTask]}
        summon={summonPort({ teams: [], summoned: { kind: 'team', id: 'research-team' } })}
      />,
    );
    expect(document.querySelector('[data-team-activity]')).toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();
  });

  it('团队形态下一条活跃条目都没有时面板照样在——名册本身就是内容', () => {
    renderTeamPanel({ tree: [] });
    expect(document.querySelector('[data-team-activity]')).not.toBeNull();
    expect(document.querySelectorAll('[data-team-member]')).toHaveLength(2);
  });
});

describe('抬头与统计', () => {
  it('抬头挂着这个团队自己的标识，而不是别家产品名', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-team-activity]')?.getAttribute('data-team-id')).toBe(
      'research-team',
    );
  });

  it('有项在跑时活跃指示亮着，全部停下时灭掉', () => {
    const { rerender } = renderTeamPanel();
    expect(document.querySelector('[data-team-live]')?.getAttribute('data-live')).toBe('on');
    rerender(
      <ActiveDock
        rows={[]}
        tree={[item({ id: 'w1', status: 'done', assigneeRef: 'researcher' })]}
        summon={summonPort()}
        board={BOARD}
      />,
    );
    expect(document.querySelector('[data-team-live]')?.getAttribute('data-live')).toBe('off');
  });

  it('三格统计各自报自己的数：成员数、已交付 / 全部、未读', () => {
    renderTeamPanel();
    const valueOf = (id: string) =>
      document.querySelector(`[data-team-stat="${id}"]`)?.getAttribute('data-value');
    expect(valueOf('members')).toBe('2');
    expect(valueOf('done')).toBe('1');
    expect(valueOf('total')).toBe('3');
    expect(valueOf('unread')).toBe('1');
  });

  it('未读回落到 0 时那一格跟着回落', () => {
    renderTeamPanel({ board: { ...BOARD, cursor: { w1: 1 } } });
    expect(document.querySelector('[data-team-stat="unread"]')?.getAttribute('data-value')).toBe(
      '0',
    );
  });
});

describe('主理人卡', () => {
  it('报得出分派了几项、几位、几位在执行', () => {
    renderTeamPanel();
    const leader = document.querySelector('[data-team-leader]');
    expect(leader?.getAttribute('data-leader-assigned')).toBe('3');
    expect(leader?.getAttribute('data-leader-assignees')).toBe('2');
    expect(leader?.getAttribute('data-leader-working')).toBe('1');
  });

  it('一位都没在执行时不摆那一枚状态', () => {
    renderTeamPanel({ tree: [item({ id: 'w1', status: 'done', assigneeRef: 'researcher' })] });
    expect(document.querySelector('[data-leader-status]')).toBeNull();
  });
});

describe('分段进度', () => {
  it('每一档一段，段上带着自己的计数', () => {
    renderTeamPanel();
    const countOf = (id: string) =>
      document.querySelector(`[data-progress-segment="${id}"]`)?.getAttribute('data-count');
    expect(countOf('active')).toBe('1');
    expect(countOf('blocked')).toBe('1');
    expect(countOf('done')).toBe('1');
  });

  it('计数为 0 的档不画段——一条零宽的色带只是噪音', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-progress-segment="pending"]')).toBeNull();
  });

  it('图例把核心三档摆齐，哪怕其中一档是 0', () => {
    renderTeamPanel({
      tree: [item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' })],
    });
    const legend = [...document.querySelectorAll('[data-progress-legend]')].map((node) =>
      node.getAttribute('data-progress-legend'),
    );
    expect(legend).toEqual(['active', 'blocked', 'done']);
  });
});

describe('提示条', () => {
  it('有项等前置时摆一条提示，并说清是哪一档', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-team-hint]')?.getAttribute('data-hint-kind')).toBe(
      'blocked',
    );
  });

  it('一项工作项都没有时不摆提示条', () => {
    renderTeamPanel({ tree: [] });
    expect(document.querySelector('[data-team-hint]')).toBeNull();
  });
});

describe('成员名册', () => {
  it('每一位一张卡，卡上带着自己的完成 / 总数与状态档', () => {
    renderTeamPanel();
    const researcher = document.querySelector('[data-team-member="researcher"]');
    expect(researcher?.getAttribute('data-member-done')).toBe('1');
    expect(researcher?.getAttribute('data-member-total')).toBe('2');
    expect(researcher?.getAttribute('data-member-state')).toBe('working');
    expect(
      document.querySelector('[data-team-member="reviewer"]')?.getAttribute('data-member-state'),
    ).toBe('waiting');
  });

  it('第二行说清这一位此刻是在执行还是在等', () => {
    renderTeamPanel();
    const kindOf = (id: string) =>
      document
        .querySelector(`[data-team-member="${id}"] [data-member-activity]`)
        ?.getAttribute('data-activity-kind');
    expect(kindOf('researcher')).toBe('executing');
    expect(kindOf('reviewer')).toBe('awaiting');
  });

  it('名册上没有的执行者照常出一张卡，并标出这一位不在名册上', () => {
    renderTeamPanel({
      tree: [item({ id: 'w1', status: 'in_progress', assigneeRef: 'ghost' })],
    });
    const ghost = document.querySelector('[data-team-member="ghost"]');
    expect(ghost).not.toBeNull();
    expect(ghost?.getAttribute('data-member-known')).toBe('false');
  });

  it('收起之后成员卡整块不渲染，再点一次回来', () => {
    renderTeamPanel();
    const toggle = document.querySelector('[data-roster-toggle]') as HTMLElement;
    fireEvent.click(toggle);
    expect(document.querySelectorAll('[data-team-member]')).toHaveLength(0);
    fireEvent.click(document.querySelector('[data-roster-toggle]') as HTMLElement);
    expect(document.querySelectorAll('[data-team-member]')).toHaveLength(2);
  });
});

describe('短号必与标题同现（D8）', () => {
  it('屏幕上每一处短号，都在同一个引用块里带着标题', () => {
    renderTeamPanel();
    const codes = [...document.querySelectorAll('[data-task-code]')];
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      const ref = code.closest('[data-task-ref]');
      expect(ref).not.toBeNull();
      const title = ref?.querySelector('[data-task-title]');
      expect(title).not.toBeNull();
      expect(title?.textContent).not.toBe('');
    }
  });
});

describe('依赖图', () => {
  it('每一项一个节点，节点上带着自己的档位', () => {
    renderTeamPanel();
    expect(document.querySelectorAll('[data-dag-node]')).toHaveLength(3);
    expect(document.querySelector('[data-dag-node="w3"]')?.getAttribute('data-task-phase')).toBe(
      'blocked',
    );
  });

  it('依赖边前置在左、后继在右，一条边一个标记', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-dag-edge="w1->w3"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-dag-edge]')).toHaveLength(1);
  });

  it('悬停一个节点，整条依赖链跟着高亮，链外的不亮', () => {
    renderTeamPanel();
    fireEvent.mouseEnter(document.querySelector('[data-dag-node="w3"]') as HTMLElement);
    expect(document.querySelector('[data-dag-node="w3"]')?.getAttribute('data-chain')).toBe('on');
    expect(document.querySelector('[data-dag-node="w1"]')?.getAttribute('data-chain')).toBe('on');
    expect(document.querySelector('[data-dag-node="w2"]')?.getAttribute('data-chain')).toBe('off');
  });

  it('移开之后高亮跟着散掉', () => {
    renderTeamPanel();
    const node = document.querySelector('[data-dag-node="w3"]') as HTMLElement;
    fireEvent.mouseEnter(node);
    fireEvent.mouseLeave(node);
    expect(document.querySelector('[data-dag-node="w1"]')?.getAttribute('data-chain')).toBe('off');
  });

  it('点一下固定住：鼠标移开高亮还在', () => {
    renderTeamPanel();
    const node = document.querySelector('[data-dag-node="w3"]') as HTMLElement;
    fireEvent.click(node);
    fireEvent.mouseLeave(node);
    expect(document.querySelector('[data-dag-node="w1"]')?.getAttribute('data-chain')).toBe('on');
    expect(document.querySelector('[data-dag-node="w3"]')?.getAttribute('data-selected')).toBe(
      'true',
    );
  });

  it('再点同一个解除固定', () => {
    renderTeamPanel();
    const node = document.querySelector('[data-dag-node="w3"]') as HTMLElement;
    fireEvent.click(node);
    fireEvent.click(document.querySelector('[data-dag-node="w3"]') as HTMLElement);
    expect(document.querySelector('[data-dag-node="w3"]')?.getAttribute('data-selected')).toBe(
      'false',
    );
  });

  it('收起之后依赖图整块不渲染', () => {
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-dag-toggle]') as HTMLElement);
    expect(document.querySelectorAll('[data-dag-node]')).toHaveLength(0);
  });
});

describe('选中项详情', () => {
  it('没点过时详情落在正在进行的那一项上', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-team-task-detail]')?.getAttribute('data-task-id')).toBe(
      'w1',
    );
  });

  it('点一个节点，详情跟着换到那一项，并列出它的上游', () => {
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-dag-node="w3"]') as HTMLElement);
    const detail = document.querySelector('[data-team-task-detail]');
    expect(detail?.getAttribute('data-task-id')).toBe('w3');
    expect(detail?.querySelector('[data-detail-upstream]')?.getAttribute('data-count')).toBe('1');
    expect(detail?.querySelector('[data-detail-downstream]')?.getAttribute('data-count')).toBe('0');
  });

  it('一项工作项都没有时不摆详情卡', () => {
    renderTeamPanel({ tree: [] });
    expect(document.querySelector('[data-team-task-detail]')).toBeNull();
  });
});

describe('点一下滚到转录对应行', () => {
  function anchor(rowId: string): HTMLElement {
    const node = document.createElement('div');
    node.setAttribute('data-dock-target', rowId);
    document.body.appendChild(node);
    return node;
  }

  it('点成员卡滚到这一位那一行', () => {
    const target = anchor('member::researcher::w1');
    const scrollIntoView = vi.fn();
    target.scrollIntoView = scrollIntoView;
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-team-member="researcher"]') as HTMLElement);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    target.remove();
  });

  it('点依赖图上的节点滚到那一项对应的行', () => {
    const target = anchor('member::reviewer::w3');
    const scrollIntoView = vi.fn();
    target.scrollIntoView = scrollIntoView;
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-dag-node="w3"]') as HTMLElement);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    target.remove();
  });

  it('转录里没有那一行时摆一条看得见的提示，不静默失败', () => {
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-team-member="researcher"]') as HTMLElement);
    expect(document.querySelector('[data-team-missing]')).not.toBeNull();
  });
});

describe('折叠与断点', () => {
  it('窄于断点时收成一枚徽章', () => {
    setViewportWidth(NARROW_VIEWPORT);
    renderTeamPanel();
    expect(document.querySelector('[data-team-activity-badge]')).not.toBeNull();
    expect(document.querySelector('[data-team-activity]')).toBeNull();
  });

  it('点徽章展开', () => {
    setViewportWidth(NARROW_VIEWPORT);
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-team-activity-badge]') as HTMLElement);
    expect(document.querySelector('[data-team-activity]')).not.toBeNull();
  });

  it('宽窗口下也收得起来', () => {
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-team-collapse]') as HTMLElement);
    expect(document.querySelector('[data-team-activity]')).toBeNull();
    expect(document.querySelector('[data-team-activity-badge]')).not.toBeNull();
  });

  it('一枚按钮把两块分区一起折起来', () => {
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-team-sections]') as HTMLElement);
    expect(document.querySelectorAll('[data-team-member]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-dag-node]')).toHaveLength(0);
  });
});
