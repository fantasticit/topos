/**
 * 团队活动面板**派生层**的用例（`topos-team-orchestration` 二期，tasks.md 第 5 节）。
 *
 * 这份文件是这块面板的主战场：短号编号、按 `assigneeRef` 分组、分段进度、摘要句、
 * DAG 的正反向边全部是纯函数，能在不渲染一个节点的前提下钉死。组件那一侧只负责
 * 把这份视图模型摆出来。
 *
 * 四条边界用例是清单点名要的：成员一项都没有、成员项全是 `pending`、依赖成环、
 * `assigneeRef` 指向名册上没有的人（**fail open：照常显示，不吞**）。
 */
import { describe, expect, it } from 'vitest';

import { teamActivityViewOf, teamChainOf } from '@/team-activity-data.js';
import type { SummonCard } from '@/summon-catalog.js';
import type { WorkItemView } from '@topos/core/protocol';

function card(overrides: Partial<SummonCard> = {}): SummonCard {
  return {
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
    ...overrides,
  };
}

function item(overrides: Partial<WorkItemView> & { id: string }): WorkItemView {
  return {
    title: `工作项 ${overrides.id}`,
    status: 'pending',
    scope: 'session',
    assignee: 'topos.team.member',
    ...overrides,
  };
}

const THREE_ITEMS: readonly WorkItemView[] = [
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

function viewOf(tree: readonly WorkItemView[], unread = 0, overrides: Partial<SummonCard> = {}) {
  return teamActivityViewOf({ card: card(overrides), tree, unread });
}

describe('短号（D8）', () => {
  it('按树序编号 t1 / t2 / t3', () => {
    const view = viewOf(THREE_ITEMS);
    expect(view.tasks.map((task) => task.code)).toEqual(['t1', 't2', 't3']);
    expect(view.tasks.map((task) => task.workId)).toEqual(['w1', 'w2', 'w3']);
  });

  it('新项追加在末尾时，已有项的号不变', () => {
    const before = viewOf(THREE_ITEMS);
    const after = viewOf([...THREE_ITEMS, item({ id: 'w4', assigneeRef: 'reviewer' })]);
    const codeOf = (view: ReturnType<typeof viewOf>, workId: string) =>
      view.tasks.find((task) => task.workId === workId)?.code;
    expect(codeOf(after, 'w1')).toBe(codeOf(before, 'w1'));
    expect(codeOf(after, 'w3')).toBe(codeOf(before, 'w3'));
    expect(codeOf(after, 'w4')).toBe('t4');
  });

  /**
   * **短号永远与标题同时出现**（D8 第二条硬约束）。派生层这一侧的落法是：凡是带
   * `code` 的那个结构，同一个结构上必须有一个非空的 `title`——单独出现的短号就退回
   * 成了一个不透明标识。组件那一侧另有一条同名判据（结构上比对两个节点）。
   */
  it('每一处带短号的引用都同时带着标题', () => {
    const view = viewOf(THREE_ITEMS, 2);
    for (const task of view.tasks) {
      expect(task.title).not.toBe('');
    }
    const waiting = view.members.find((member) => member.id === 'reviewer')?.activity;
    expect(waiting?.kind).toBe('awaiting');
    if (waiting?.kind === 'awaiting') {
      expect(waiting.blocker.title).toBe('收集竞品端点');
      expect(waiting.task.title).toBe('复核结论');
    }
  });
});

describe('按 assigneeRef 分组', () => {
  it('两位成员各自的完成 / 总数分开算', () => {
    const view = viewOf(THREE_ITEMS);
    const byId = new Map(view.members.map((member) => [member.id, member]));
    expect(byId.get('researcher')?.total).toBe(2);
    expect(byId.get('researcher')?.done).toBe(1);
    expect(byId.get('reviewer')?.total).toBe(1);
    expect(byId.get('reviewer')?.done).toBe(0);
  });

  it('主理人不出现在成员名册里——他有自己那张卡', () => {
    const view = viewOf(THREE_ITEMS);
    expect(view.members.map((member) => member.id)).not.toContain('chief-editor');
    expect(view.leader.id).toBe('chief-editor');
  });

  it('有项在跑的那位是执行中，只有未开工项的那位是等待', () => {
    const view = viewOf(THREE_ITEMS);
    const byId = new Map(view.members.map((member) => [member.id, member]));
    expect(byId.get('researcher')?.state).toBe('working');
    expect(byId.get('reviewer')?.state).toBe('waiting');
  });

  it('正在执行的那一项被指名，且它就是这位成员在跑的那一条', () => {
    const view = viewOf(THREE_ITEMS);
    const activity = view.members.find((member) => member.id === 'researcher')?.activity;
    expect(activity?.kind).toBe('executing');
    if (activity?.kind === 'executing') {
      expect(activity.task.workId).toBe('w1');
    }
  });

  it('等待的那位说得出挡着它的是哪一项、那一项归谁', () => {
    const view = viewOf(THREE_ITEMS);
    const activity = view.members.find((member) => member.id === 'reviewer')?.activity;
    expect(activity?.kind).toBe('awaiting');
    if (activity?.kind === 'awaiting') {
      expect(activity.blocker.workId).toBe('w1');
      expect(activity.blockerOwner).toBe('林澈');
    }
  });
});

describe('边界：成员一项都没有', () => {
  it('名册上仍有这一位，分母是 0，活动档位是未分派', () => {
    const view = viewOf([item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' })]);
    const idle = view.members.find((member) => member.id === 'reviewer');
    expect(idle).not.toBeUndefined();
    expect(idle?.total).toBe(0);
    expect(idle?.state).toBe('idle');
    expect(idle?.activity.kind).toBe('unassigned');
  });

  it('一项工作项都没有时，名册照样是全体成员', () => {
    const view = viewOf([]);
    expect(view.members.map((member) => member.id)).toEqual(['researcher', 'reviewer']);
    expect(view.stats.total).toBe(0);
    expect(view.hint).toBeUndefined();
  });
});

describe('边界：成员项全是 pending', () => {
  it('没有任何前置挡着时是「可以开始」而不是「等待前置」', () => {
    const view = viewOf([
      item({ id: 'w1', assigneeRef: 'researcher' }),
      item({ id: 'w2', assigneeRef: 'researcher' }),
    ]);
    const member = view.members.find((one) => one.id === 'researcher');
    expect(member?.state).toBe('waiting');
    expect(member?.activity.kind).toBe('ready');
  });
});

describe('边界：依赖成环', () => {
  const CYCLE: readonly WorkItemView[] = [
    item({ id: 'w1', assigneeRef: 'researcher', dependsOn: ['w3'] }),
    item({ id: 'w2', assigneeRef: 'researcher', dependsOn: ['w1'] }),
    item({ id: 'w3', assigneeRef: 'reviewer', dependsOn: ['w2'] }),
  ];

  it('三项互相依赖成环时照样算得出视图，不死循环', () => {
    const view = viewOf(CYCLE);
    expect(view.tasks).toHaveLength(3);
    expect(view.tasks.every((task) => Number.isFinite(task.depth))).toBe(true);
  });

  it('环上任取一点求依赖链，得到的是这个环本身，不是无穷展开', () => {
    const view = viewOf(CYCLE);
    expect([...teamChainOf(view.tasks, 'w1')].sort()).toEqual(['w1', 'w2', 'w3']);
  });
});

describe('边界：assigneeRef 指向名册上没有的人（fail open）', () => {
  it('照常给他一张卡，且标出这一位不在名册上', () => {
    const view = viewOf([item({ id: 'w1', status: 'in_progress', assigneeRef: 'ghost' })]);
    const ghost = view.members.find((member) => member.id === 'ghost');
    expect(ghost).not.toBeUndefined();
    expect(ghost?.known).toBe(false);
    expect(ghost?.total).toBe(1);
    // 名册上那两位一个都没少——fail open 是"多显示一个"，不是"换掉名册"。
    expect(view.members.map((member) => member.id)).toEqual(['researcher', 'reviewer', 'ghost']);
  });

  it('那一项照样进总进度，不被吞掉', () => {
    const view = viewOf([item({ id: 'w1', status: 'in_progress', assigneeRef: 'ghost' })]);
    expect(view.stats.total).toBe(1);
    expect(view.progress.find((segment) => segment.id === 'active')?.count).toBe(1);
  });
});

describe('分段进度', () => {
  it('按状态分档计数，分母是整棵树', () => {
    const view = viewOf(THREE_ITEMS);
    const counts = Object.fromEntries(view.progress.map((one) => [one.id, one.count]));
    expect(counts).toMatchObject({ active: 1, blocked: 1, done: 1, pending: 0, stopped: 0 });
    expect(view.stats.total).toBe(3);
    expect(view.stats.done).toBe(1);
  });

  it('核心三档恒进图例，计数为 0 的其余档不进', () => {
    const view = viewOf(THREE_ITEMS);
    const legend = view.progress.filter((one) => one.legend).map((one) => one.id);
    expect(legend).toEqual(['active', 'blocked', 'done']);
  });

  it('未开始档一旦有项就进图例', () => {
    const view = viewOf([...THREE_ITEMS, item({ id: 'w4', assigneeRef: 'reviewer' })]);
    const legend = view.progress.filter((one) => one.legend).map((one) => one.id);
    expect(legend).toEqual(['active', 'blocked', 'pending', 'done']);
  });

  it('失败与取消落同一档，不冒充已交付', () => {
    const view = viewOf([
      item({ id: 'w1', status: 'failed', assigneeRef: 'researcher' }),
      item({ id: 'w2', status: 'cancelled', assigneeRef: 'reviewer' }),
    ]);
    const counts = Object.fromEntries(view.progress.map((one) => [one.id, one.count]));
    expect(counts.stopped).toBe(2);
    expect(counts.done).toBe(0);
    expect(view.stats.done).toBe(0);
  });
});

describe('主理人那张卡的摘要', () => {
  it('分派了几项、给了几位，都按真实数据数', () => {
    const view = viewOf(THREE_ITEMS);
    expect(view.leader.assigned).toBe(3);
    expect(view.leader.assignees).toBe(2);
    expect(view.leader.working).toBe(1);
  });

  it('一项都没分派时三个数都是 0', () => {
    const view = viewOf([]);
    expect(view.leader.assigned).toBe(0);
    expect(view.leader.assignees).toBe(0);
    expect(view.leader.working).toBe(0);
  });

  it('人名与职业取自名册，不是 agent 标识', () => {
    const view = viewOf(THREE_ITEMS);
    expect(view.leader.displayName).toBe('沈砚');
    expect(view.leader.profession).toBe('研究主编');
  });
});

describe('提示条', () => {
  it('有项受阻时指名道姓说是哪一项', () => {
    const view = viewOf(THREE_ITEMS);
    expect(view.hint?.kind).toBe('blocked');
    if (view.hint?.kind === 'blocked') {
      expect(view.hint.task.workId).toBe('w3');
      expect(view.hint.others).toBe(0);
      expect(view.hint.movable).toBe(1);
    }
  });

  it('没有受阻、有项在跑时报的是在跑的条数', () => {
    const view = viewOf([item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' })]);
    expect(view.hint?.kind).toBe('running');
    if (view.hint?.kind === 'running') {
      expect(view.hint.count).toBe(1);
    }
  });

  it('全部交付时报的是已交付', () => {
    const view = viewOf([item({ id: 'w1', status: 'done', assigneeRef: 'researcher' })]);
    expect(view.hint?.kind).toBe('settled');
  });

  it('只有未开始的项时报的是待开始', () => {
    const view = viewOf([item({ id: 'w1', assigneeRef: 'researcher' })]);
    expect(view.hint?.kind).toBe('idle');
  });
});

describe('DAG 的正反向边', () => {
  it('反向边由正向边导出，前置在左后继在右', () => {
    const view = viewOf(THREE_ITEMS);
    const byId = new Map(view.tasks.map((task) => [task.workId, task]));
    expect(byId.get('w3')?.dependsOn).toEqual(['w1']);
    expect(byId.get('w1')?.dependents).toEqual(['w3']);
    expect(byId.get('w1')?.depth).toBe(0);
    expect(byId.get('w3')?.depth).toBe(1);
  });

  it('指向树上不存在的前置时那条边不画，也不把节点弄丢', () => {
    const view = viewOf([item({ id: 'w1', assigneeRef: 'researcher', dependsOn: ['ghost'] })]);
    expect(view.tasks).toHaveLength(1);
    expect(view.tasks[0]?.dependsOn).toEqual([]);
  });

  it('依赖链含前后两个方向', () => {
    const view = viewOf([
      item({ id: 'w1', assigneeRef: 'researcher' }),
      item({ id: 'w2', assigneeRef: 'researcher', dependsOn: ['w1'] }),
      item({ id: 'w3', assigneeRef: 'reviewer', dependsOn: ['w2'] }),
      item({ id: 'w4', assigneeRef: 'reviewer' }),
    ]);
    expect([...teamChainOf(view.tasks, 'w2')].sort()).toEqual(['w1', 'w2', 'w3']);
  });
});

describe('抬头与统计', () => {
  it('抬头用这个团队自己的展示名，不抄别家产品名', () => {
    expect(viewOf([]).teamName).toBe('研究小组');
  });

  it('没有展示名时退到团队标识，不编一个名字', () => {
    expect(viewOf([], 0, { displayName: undefined }).teamName).toBe('research-team');
  });

  it('未读数原样透传——它由黑板那一侧算，面板不重算一遍', () => {
    expect(viewOf(THREE_ITEMS, 7).stats.unread).toBe(7);
  });

  it('成员数不含主理人', () => {
    expect(viewOf(THREE_ITEMS).stats.members).toBe(2);
  });
});

describe('转录锚点', () => {
  it('派给成员的项指向那位成员的转录行', () => {
    const view = viewOf(THREE_ITEMS);
    expect(view.tasks.find((task) => task.workId === 'w1')?.anchorRowId).toBe(
      'member::researcher::w1',
    );
  });

  it('没有执行者身份的项指向工作项行', () => {
    const view = viewOf([item({ id: 'w1', assignee: 'self' })]);
    expect(view.tasks[0]?.anchorRowId).toBe('task-w1');
  });
});
