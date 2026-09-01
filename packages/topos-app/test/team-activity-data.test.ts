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

/**
 * 解析不过的 `TEAM.md` 那一档：没有主理人、没有成员，**也没有那张 `people` 表**。
 * 形状照 `topos-host` 的 `summon.ts` 对坏配置的处置（`lead: config?.leader ?? ''`、
 * `members: []`）——那是它**故意**保留可见的形态，不是我编的。
 */
const BROKEN_CARD: SummonCard = {
  kind: 'team',
  id: 'research-team',
  lead: '',
  displayName: '研究小组',
  members: [],
  skills: [],
  source: 'package',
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
   * **拿得到短号就一定拿得到标题**。D8 第二条这一轮改写过（原文是「短号永远与标题
   * 同时出现」，`design.md` 里留着那段引注）：**呈现**那一侧现在允许短号单独出现，
   * 前提是同一面板内有对应表、且单独出现时带 `title` 属性。
   *
   * 派生层这一条**不受那次改写影响，也不是它的旧版残留**：它守的是数据形状——凡是带
   * `code` 的结构上必有非空 `title`，呈现那一侧才**有可能**把 `title` 属性填出来。
   * 少了这一条，`TeamTaskChip` 只能拼出一个当屏解析不了的短号。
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

  it('有项在跑的那位是执行中，被前置挡着的那位是等待前置', () => {
    const view = viewOf(THREE_ITEMS);
    const byId = new Map(view.members.map((member) => [member.id, member]));
    expect(byId.get('researcher')?.state).toBe('working');
    expect(byId.get('reviewer')?.state).toBe('blocked');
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
  /**
   * **这一档与「等待前置」必须分得开**（三期落地 `WorkItem.hold` 之后）：被前置挡着的
   * 项会自己往前走，而这一档只剩两种长期成因——那个人正忙，或者主理人 `hold` 压着，
   * 后者不推它永远不动。合成一档的话，屏幕上那句「等待中」对被压住的那一半是假话。
   */
  it('没有任何前置挡着时落 pending 档，与 blocked 分开', () => {
    const view = viewOf([
      item({ id: 'w1', assigneeRef: 'researcher' }),
      item({ id: 'w2', assigneeRef: 'researcher' }),
    ]);
    const member = view.members.find((one) => one.id === 'researcher');
    expect(member?.state).toBe('pending');
    expect(member?.activity.kind).toBe('ready');
  });

  it('一位一项都没分到时既不是 pending 也不是 blocked', () => {
    const view = viewOf([item({ id: 'w1', assigneeRef: 'researcher' })]);
    expect(view.members.find((one) => one.id === 'reviewer')?.state).toBe('idle');
  });
});

describe('受阻但说不出在等什么（四种受阻里的三种）', () => {
  /**
   * **`blockReason` 四种取值里只有 `awaiting-dependency` 与 `dependsOn` 相关**，而
   * `tree.ts` 强制每条 `blocked` 都带原因——所以这一支是常态不是边角。第四条路是
   * `dependsOn` 指向本会话树之外的项，被 `nodesOf` 的 `present` 滤掉。
   *
   * 此前它与「还没开工」共用 `ready` 这个 `kind`，于是档位落到 `pending`、屏幕上写
   * 「未开始 / 待开始 t1」，而同一屏的进度图例与提示条都说它受阻——**三句话里错的
   * 那一句，恰好把唯一需要用户动手的那一项说成了"还没轮到"**。
   */
  const AWAITING_USER: readonly WorkItemView[] = [
    item({
      id: 'w1',
      title: '确认投放口径',
      status: 'blocked',
      assigneeRef: 'researcher',
      blocked: { kind: 'awaiting-user', ref: 'req-1' },
    }),
  ];

  it('等用户拍板的那一项落 stalled，不是 pending', () => {
    const member = viewOf(AWAITING_USER).members.find((one) => one.id === 'researcher');
    expect(member?.activity.kind).toBe('stalled');
    expect(member?.state).toBe('stalled');
    expect(member?.state).not.toBe('pending');
  });

  it('前置指到本会话树之外时同样落 stalled', () => {
    const view = viewOf([
      item({
        id: 'w1',
        status: 'blocked',
        assigneeRef: 'researcher',
        dependsOn: ['w-in-another-session'],
        blocked: { kind: 'awaiting-dependency', ref: 'w-in-another-session' },
      }),
    ]);
    expect(view.members.find((one) => one.id === 'researcher')?.state).toBe('stalled');
  });

  it('说得出在等哪一项时仍然是 awaiting，不退到 stalled', () => {
    const member = viewOf(THREE_ITEMS).members.find((one) => one.id === 'reviewer');
    expect(member?.activity.kind).toBe('awaiting');
    expect(member?.state).toBe('blocked');
  });

  /** **档位与整块面板别的地方一致**：进度图例把它数进 `blocked` 那一格。 */
  it('它在进度条上仍然计入受阻那一档', () => {
    const view = viewOf(AWAITING_USER);
    expect(view.progress.find((one) => one.id === 'blocked')?.count).toBe(1);
    expect(view.progress.find((one) => one.id === 'pending')?.count).toBe(0);
  });
});

describe('手上只剩失败 / 取消项的成员', () => {
  /**
   * 此前 `activityOf` 只找 `active` / `blocked` / `pending`，`stopped` 掉进 `settled`
   * 兜底：卡上是「已完成」+「已完成全部分派的工作项」，右边写着 **0/1**——同一张卡上
   * 两句互相打脸，而真相是"这一项跑砸了，没人在管"。
   */
  it('不许落 settled——分子分母对不上就不是"已完成"', () => {
    const member = viewOf([
      item({ id: 'w1', status: 'failed', assigneeRef: 'researcher' }),
    ]).members.find((one) => one.id === 'researcher');
    expect(member?.activity.kind).toBe('stopped');
    expect(member?.state).toBe('stopped');
    expect(member?.done).toBe(0);
    expect(member?.total).toBe(1);
  });

  it('干完一项、跑砸一项时同样不是 settled', () => {
    const member = viewOf([
      item({ id: 'w1', status: 'done', assigneeRef: 'researcher' }),
      item({ id: 'w2', status: 'cancelled', assigneeRef: 'researcher' }),
    ]).members.find((one) => one.id === 'researcher');
    expect(member?.state).toBe('stopped');
    expect(member?.done).toBe(1);
    expect(member?.total).toBe(2);
  });

  it('每一项都 done 时才是 settled', () => {
    const member = viewOf([
      item({ id: 'w1', status: 'done', assigneeRef: 'researcher' }),
      item({ id: 'w2', status: 'done', assigneeRef: 'researcher' }),
    ]).members.find((one) => one.id === 'researcher');
    expect(member?.state).toBe('settled');
    expect(member?.done).toBe(member?.total);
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

  /**
   * **`working` 数的是"几位在执行"，不是"几项在跑"**（评审 finding 9，两期交界处查出来）。
   *
   * 三期的招牌是「三个人并行不再需要先建并行容器」，而画这三个人的正是这个数。此前
   * **全部夹具最多只有一项 `in_progress`**——含 `THREE_ITEMS` 在内一条都没有两项同时
   * 进行中的树，于是这个去重集合只在 0 和 1 上被断过：把 `working.size` 换成
   * `assignedNodes.filter(active).length`，全仓一条都不红，而屏幕上那句「N 位执行中」
   * 会在一个人身兼两项时说成「2 位」。
   *
   * 对照组说明这不是普遍现象：同一段的 `assignees` 有区分力（`THREE_ITEMS` 里
   * researcher 占两项，算出来是 3 项 / 2 位）。
   */
  it('同一个人身兼两项在跑时只算一位——去重的意义就在这', () => {
    const view = viewOf([
      item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' }),
      item({ id: 'w2', status: 'in_progress', assigneeRef: 'researcher' }),
    ]);
    expect(view.leader.assigned).toBe(2);
    expect(view.leader.assignees).toBe(1);
    expect(view.leader.working).toBe(1);
  });

  it('两位各跑一项时算两位——三期那句「三个人同时开工」画的就是这个数', () => {
    const view = viewOf([
      item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' }),
      item({ id: 'w2', status: 'in_progress', assigneeRef: 'reviewer' }),
    ]);
    expect(view.leader.working).toBe(2);
    expect(view.leader.assignees).toBe(2);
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

describe('团队定义读不出来的那一档（fail open 的另一半）', () => {
  /**
   * **这是一个真实到过盘上的状态**：`topos-host` 的 `summon.ts` 对解析不过的
   * `TEAM.md` 故意保留可见（`lead: ''`、`members: []`，理由是「整条剔掉的现象是我写的
   * 团队不见了」），而 `assertSummonable` 只校验 id 在清单里——这样的团**召唤得动**。
   *
   * 派生层必须把它交出去，否则主理人卡渲染的是一个空名字，而整块面板没有一处说得出
   * 「这个团的定义读不出来」。
   */
  it('没有主理人时 known 为假，且展示名是空串而不是团队标识', () => {
    const view = teamActivityViewOf({ card: BROKEN_CARD, tree: [], unread: 0 });
    expect(view.leader.known).toBe(false);
    // **不许拿 `card.id` 顶上**——那是把不透明标识摆给用户，正是 D8 禁的。
    expect(view.leader.displayName).toBe('');
    expect(view.members).toHaveLength(0);
  });

  it('正常的团队卡 known 为真', () => {
    expect(viewOf([]).leader.known).toBe(true);
  });

  it('定义坏掉但树上仍有执行者时，那几位照常出现（fail open 不受影响）', () => {
    const view = teamActivityViewOf({
      card: BROKEN_CARD,
      tree: [item({ id: 'w1', status: 'in_progress', assigneeRef: 'ghost' })],
      unread: 0,
    });
    expect(view.leader.known).toBe(false);
    expect(view.members.map((one) => one.id)).toEqual(['ghost']);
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
