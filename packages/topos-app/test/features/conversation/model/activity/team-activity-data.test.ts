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
import { memberRefOf } from '@topos/plugin-team/member-ref';
import { describe, expect, it } from 'vitest';

import {
  teamActivityViewOf,
  teamChainOf,
} from '@/features/conversation/model/activity/team-activity-data.js';
import type { SummonCard } from '@/features/skill-catalog/model/summon-catalog.js';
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

/**
 * **运行时明确报了受阻**的那一形态：`status: 'blocked'` + `dependsOn` + `blocked`。
 *
 * 到得了盘上的两条路：一次显式的 `work_update status=blocked
 * blockReason=awaiting-dependency`；以及运行时若在建项时就按未满足的 `dependsOn` 落
 * `blocked`，`work_create` 的产物直接就是这一种。
 *
 * **另一半在 {@link PENDING_DEPS}，两种都要支持**——这一层认哪一档，与运行时在建项那一刻
 * 落不落 `blocked` 无关，那两者是互补的而不是冗余的（整段在 `team-activity-data.ts` 的
 * `TeamMemberState` 末节）。
 */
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

/**
 * **状态与前置对不上**的那一形态：两项都是 `pending`，后一项写着 `dependsOn`，
 * 一条 `blocked` 都没有。
 *
 * 到得了盘上的两条路，**都与建项那一刻无关**：前置在建项时已经满足、之后被 `reopen`
 * 掀回未完成（后继的 `status` 不会跟着变）；以及一次显式的 `work_update status=pending`
 * ——`tree.ts` 的 `applyReopen` 自己就把状态压回 `pending` 并清掉 `blockReason`。
 *
 * 它在 `activityOf` 与 `hintOf` 两层此前一次都没被断过。
 */
const PENDING_DEPS: readonly WorkItemView[] = [
  item({ id: 'w1', title: '收集竞品端点', assigneeRef: 'researcher' }),
  item({ id: 'w2', title: '复核结论', assigneeRef: 'reviewer', dependsOn: ['w1'] }),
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

  /**
   * **提示条是这块面板上唯一一句总结全局的话，而它此前会在团队全军覆没那一刻说
   * 「全部工作项已交付」。**
   *
   * `hintOf` 的分支是 blocked → active → pending → **else settled**，`stopped` 那一档
   * 没有出口。同一屏上：`stats` 写「0/2 已交付」、图例写「已交付 0 · 已中止 2」、
   * 成员卡写 `0/2`——三处都对，唯独顶上那句说活干完了，用户据此收工。
   *
   * 成员卡那一层早就修过同一个 bug（`activityOf` 的 `stopped` 支），**提示条这一层
   * 漏了**：那轮的用例也只钉了全 `done` 那一档，失败树在 hint 这一层一条断言都没有。
   */
  it('全军覆没时不许说「已交付」', () => {
    const view = viewOf([
      item({ id: 'w1', status: 'failed', assigneeRef: 'researcher' }),
      item({ id: 'w2', status: 'cancelled', assigneeRef: 'researcher' }),
    ]);
    expect(view.hint?.kind).toBe('stopped');
    expect(view.hint?.kind).not.toBe('settled');
    if (view.hint?.kind === 'stopped') {
      expect(view.hint.count).toBe(2);
      expect(view.hint.done).toBe(0);
    }
    // 与同一屏那两个数字对得上——这条不对拍的话，"已交付 0" 与 hint 又会各说各的。
    expect(view.stats.done).toBe(0);
    expect(view.stats.total).toBe(2);
  });

  it('一成一败同样不是 settled，且报得出各有几项', () => {
    const view = viewOf([
      item({ id: 'w1', status: 'done', assigneeRef: 'researcher' }),
      item({ id: 'w2', status: 'failed', assigneeRef: 'researcher' }),
    ]);
    expect(view.hint?.kind).toBe('stopped');
    if (view.hint?.kind === 'stopped') {
      expect(view.hint.done).toBe(1);
      expect(view.hint.count).toBe(1);
    }
  });

  it('每一项都 done 时才是 settled', () => {
    const view = viewOf([
      item({ id: 'w1', status: 'done', assigneeRef: 'researcher' }),
      item({ id: 'w2', status: 'done', assigneeRef: 'reviewer' }),
    ]);
    expect(view.hint?.kind).toBe('settled');
  });

  /**
   * **走规范路径的串行依赖也要落 `blocked` 档**（与三期对齐）：只认 `phase ===
   * 'blocked'` 的话，`PENDING_DEPS` 会报「2 项工作项尚未开始」——把一条推不动的项
   * 说成"还没开始"，而用户正是照着这句话决定要不要再等。
   */
  it('pending + 未满足的 dependsOn 计入受阻，不报「尚未开始」', () => {
    const view = viewOf(PENDING_DEPS);
    expect(view.hint?.kind).toBe('blocked');
    if (view.hint?.kind === 'blocked') {
      expect(view.hint.task.workId).toBe('w2');
      expect(view.hint.others).toBe(0);
      /*
       * **「推得动的还有几项」不许把等前置的那一项算进去**。w1 推得动、w2 不推得动，
       * 所以是 1。此前 `movable = active + pending` 把 w2 也数进去，答案是 2——
       * 数字系统性偏大，而它正是用户判断"要不要再等"的依据。
       */
      expect(view.hint.movable).toBe(1);
    }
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
  /**
   * **成员行只由 `member.started` 建出来**（`transcript-member.ts`），而
   * `transcript-work.ts` 的 `representedByOwnCard` 专门为"那张卡还没到场"的项保留了
   * `task-<id>` 行。此前面板无条件给 `member::…`，于是一条 `pending` / 被 `hold` 压着
   * 的成员项**必然**点不动——三档降级链全部落空，屏幕上只剩「尚未在当前对话记录中
   * 出现」，而正确的锚点就在同一屏的清单卡上。
   */
  it('派给成员的项两个锚点都给：成员行在前，任务行在后', () => {
    const view = viewOf(THREE_ITEMS);
    expect(view.tasks.find((task) => task.workId === 'w1')?.anchorRowIds).toEqual([
      'member::researcher::w1',
      'task-w1',
    ]);
  });

  /**
   * **不按状态挑一个**：一项先 `in_progress`（成员行已建、任务行已撤）之后被改成
   * `blocked`，那时成员行仍在而任务行早没了——挑 `task-<id>` 会把一个本来点得动的项
   * 点死。两行按构造互斥（`withoutTaskRowOf`），所以两个都给、谁在滚谁。
   */
  it('还没开工的成员项同样两个都给，不因状态少给一个', () => {
    const view = viewOf(PENDING_DEPS);
    expect(view.tasks.find((task) => task.workId === 'w2')?.anchorRowIds).toEqual([
      'member::reviewer::w2',
      'task-w2',
    ]);
  });

  it('没有执行者身份的项只指向工作项行', () => {
    const view = viewOf([item({ id: 'w1', assignee: 'self' })]);
    expect(view.tasks[0]?.anchorRowIds).toEqual(['task-w1']);
  });

  it('一项都没分到的成员卡一个锚点候选都没有', () => {
    const view = viewOf([item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' })]);
    expect(view.members.find((one) => one.id === 'reviewer')?.anchorRowIds).toEqual([]);
  });
});

describe('等前置：两种 phase 都要认（与三期对齐）', () => {
  /**
   * **等前置的项，运行时报 `blocked` 还是 `pending` 两种都到得了盘上**（一条前置被
   * `reopen` 掀回未完成，后继的 `status` 不会跟着变；`applyReopen` 自己也把状态压回
   * `pending`）。只认 `phase === 'blocked'` 的话，`pending` 那一半会落进「未开始」
   * ——一个明写着"不承诺会自动前进"的词，对这一种恰恰是错的。
   */
  it('pending + 未满足的 dependsOn 给的是「等前置」，不是「未开始」', () => {
    const view = viewOf(PENDING_DEPS);
    const member = view.members.find((one) => one.id === 'reviewer');
    expect(member?.activity.kind).toBe('awaiting');
    expect(member?.state).toBe('blocked');
    if (member?.activity.kind === 'awaiting') {
      expect(member.activity.blocker.workId).toBe('w1');
      expect(member.activity.blockerOwner).toBe('林澈');
    }
  });

  /**
   * **一屏之内不许两个数字各按各的规矩算。** 档位同时喂着进度条、图例、依赖图节点、
   * 提示条与成员卡；只在成员卡那一层认「pending + 未满足前置 = 受阻」，屏幕上就会
   * 出现「t2 受阻」紧挨着「受阻 0 · 未开始 2」。
   */
  it('这一项在进度分档里也落受阻，不落未开始', () => {
    const view = viewOf(PENDING_DEPS);
    const counts = Object.fromEntries(view.progress.map((one) => [one.id, one.count]));
    expect(counts).toMatchObject({ blocked: 1, pending: 1, active: 0, done: 0, stopped: 0 });
    expect(view.tasks.find((task) => task.workId === 'w2')?.phase).toBe('blocked');
    // 前面那一项没有前置压着，仍然是「未开始」——两档必须分得开。
    expect(view.tasks.find((task) => task.workId === 'w1')?.phase).toBe('pending');
  });

  /** 解析不到的前置**不算未满足**：本端说不出它满没满足，编「受阻」与编「就绪」一样是编。 */
  it('前置指到树外时档位不动，仍是未开始', () => {
    const view = viewOf([item({ id: 'w2', assigneeRef: 'reviewer', dependsOn: ['ghost'] })]);
    expect(view.tasks[0]?.phase).toBe('pending');
  });

  it('前置全 done 之后同一位就回到「未开始」', () => {
    const view = viewOf([
      item({ id: 'w1', status: 'done', assigneeRef: 'researcher' }),
      item({ id: 'w2', assigneeRef: 'reviewer', dependsOn: ['w1'] }),
    ]);
    const member = view.members.find((one) => one.id === 'reviewer');
    expect(member?.activity.kind).toBe('ready');
    expect(member?.state).toBe('pending');
  });

  /** 前置指到树外时**不编一个前置**：那一档退回「未开始」，与 `stalled` 同一条纪律。 */
  it('前置指到本会话树之外的 pending 项不冒充等前置', () => {
    const view = viewOf([item({ id: 'w2', assigneeRef: 'reviewer', dependsOn: ['ghost'] })]);
    expect(view.members.find((one) => one.id === 'reviewer')?.activity.kind).toBe('ready');
  });
});

describe('前置已经永久死了', () => {
  /**
   * `activityOf` 此前的判据是「≠ done」，于是 `failed` / `cancelled` 的前置与"正在跑
   * 的前置"完全同形，屏幕上都是「等待前置」。而那一档的正当性逐字写着"前置一 `done`
   * 它就就绪"——前置终结之后它永远不会往前走（`plugin-work` 的判据是 `done` 不是
   * "终态"），唯一出路是对前置提交一次 `work_waive awaiting-dependency`。
   */
  const DEAD_BLOCKER: readonly WorkItemView[] = [
    item({ id: 'w1', title: '收集竞品端点', status: 'failed', assigneeRef: 'researcher' }),
    item({ id: 'w2', title: '复核结论', assigneeRef: 'reviewer', dependsOn: ['w1'] }),
  ];

  it('落 stranded 而不是 awaiting——它不会自己往前走', () => {
    const member = viewOf(DEAD_BLOCKER).members.find((one) => one.id === 'reviewer');
    expect(member?.activity.kind).toBe('stranded');
    expect(member?.state).toBe('stranded');
    expect(member?.state).not.toBe('blocked');
  });

  it('指名道姓说出死掉的是哪一项、归谁', () => {
    const activity = viewOf(DEAD_BLOCKER).members.find((one) => one.id === 'reviewer')?.activity;
    expect(activity?.kind).toBe('stranded');
    if (activity?.kind === 'stranded') {
      expect(activity.blocker.workId).toBe('w1');
      expect(activity.blockerOwner).toBe('林澈');
    }
  });

  /**
   * **一条死的就够**：全部前置都得 `done` 才放行，所以别的前置跑得再顺也救不回来。
   * 上屏的必须是那条死的——它才是用户要处置的那一条。
   */
  it('两条前置里死了一条，仍然是 stranded，且指着死掉的那条', () => {
    const activity = viewOf([
      item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' }),
      item({ id: 'w2', status: 'cancelled', assigneeRef: 'researcher' }),
      item({ id: 'w3', assigneeRef: 'reviewer', dependsOn: ['w1', 'w2'] }),
    ]).members.find((one) => one.id === 'reviewer')?.activity;
    expect(activity?.kind).toBe('stranded');
    if (activity?.kind === 'stranded') {
      expect(activity.blocker.workId).toBe('w2');
    }
  });

  it('前置只是还在跑时仍然是 awaiting，不冤枉它', () => {
    const member = viewOf([
      item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' }),
      item({ id: 'w2', assigneeRef: 'reviewer', dependsOn: ['w1'] }),
    ]).members.find((one) => one.id === 'reviewer');
    expect(member?.activity.kind).toBe('awaiting');
  });
});

describe('受阻成因取自协议，不再四种同形', () => {
  /**
   * `WorkBlockedView.kind` 协议次版本 8 就在线上（`publish.ts` 的 `blockedViewOf` 把
   * 四档逐个投影），而 `nodesOf` 逐字段挑的时候没有这一栏。于是「它在等你」
   * （`awaiting-user`，四种里唯一一种必须人动手的）与「它在等配额」在成员卡上逐字
   * 同形——`stalled` 那一支「本端说不出在等什么」的立论因此不成立：说得出。
   */
  it('说不出卡在哪一项，但说得出在等什么', () => {
    const activity = viewOf([
      item({
        id: 'w1',
        status: 'blocked',
        assigneeRef: 'researcher',
        blocked: { kind: 'awaiting-user', ref: 'req-1' },
      }),
    ]).members.find((one) => one.id === 'researcher')?.activity;
    expect(activity?.kind).toBe('stalled');
    if (activity?.kind === 'stalled') {
      expect(activity.blockedKind).toBe('awaiting-user');
    }
  });

  it('等配额与等用户是两个不同的成因，不合成一档', () => {
    const kindOf = (blockedKind: string) => {
      const activity = viewOf([
        item({
          id: 'w1',
          status: 'blocked',
          assigneeRef: 'researcher',
          blocked: { kind: blockedKind },
        }),
      ]).members.find((one) => one.id === 'researcher')?.activity;
      return activity?.kind === 'stalled' ? activity.blockedKind : undefined;
    };
    expect(kindOf('awaiting-user')).toBe('awaiting-user');
    expect(kindOf('awaiting-quota')).toBe('awaiting-quota');
  });

  /** 运行时没给成因时**不编一个**：这个键干脆不写，界面退回一句通用的。 */
  it('运行时没给成因时不写这个键', () => {
    const activity = viewOf([
      item({
        id: 'w1',
        status: 'blocked',
        assigneeRef: 'researcher',
        dependsOn: ['w-in-another-session'],
      }),
    ]).members.find((one) => one.id === 'researcher')?.activity;
    expect(activity?.kind).toBe('stalled');
    if (activity?.kind === 'stalled') {
      expect(activity.blockedKind).toBeUndefined();
    }
  });
});

describe('被裁剪掉的前置要数出来', () => {
  /**
   * 依赖图不画悬空边是对的（那条边的另一端不在屏幕上），但**"这一项没有前置"与"它的
   * 前置不在本次对话里"是两件事**：详情卡此前对后一种主动断言「无前置工作项」，
   * 而运行时的事实是它正卡在一个前置上。
   */
  it('解析不到的前置计数出来，而边仍然不画', () => {
    const view = viewOf([
      item({ id: 'w1', assigneeRef: 'researcher', dependsOn: ['ghost', 'w2'] }),
      item({ id: 'w2', status: 'done', assigneeRef: 'researcher' }),
    ]);
    const node = view.tasks.find((task) => task.workId === 'w1');
    expect(node?.dependsOn).toEqual(['w2']);
    expect(node?.unresolvedDependsOn).toBe(1);
  });

  it('真的一条前置都没声明时那个数是 0', () => {
    expect(viewOf(THREE_ITEMS).tasks[0]?.unresolvedDependsOn).toBe(0);
  });
});

/**
 * **这一组守的是包边界，不是这一层的算法。**
 *
 * 上面每一份夹具写的都是 `assigneeRef: 'researcher'` ——那是加团队限定**之前**的形状，
 * 手抄的。运行时那一侧把 `ref` 改成带团队限定之后，两边文本无冲突、语义已断，而
 * **两侧谁都没跨过这条边界**：这里的夹具是手写字面量，运行时那一侧只断言自己造出来的
 * 是限定形式。实测的后果四条，每一条用户可见：两人团队显示四张成员卡；真实成员全部
 * 「未分派」、`total` 为 0 而他们的活正在跑；`member:research-team:researcher` 被当人名
 * 印到屏幕上；`anchorRowIds` 拼出 `member::member:research-team:researcher::w1`，
 * 而转录行是 `member::researcher::w1`。
 *
 * 所以这一组**从格式那一份的产出点造 `assigneeRef`**（`@topos/plugin-team/member-ref`
 * 的 `memberRefOf`），不写字面量。分隔符与转义将来怎么改，这一组自动跟着走——
 * 而"两处各写各的"这件事本身，就是这一轮要堵死的东西。
 */
describe('assigneeRef 是运行时造的那把键，不是手抄的裸成员名', () => {
  const TEAM = 'research-team';
  /** 一位成员名里**带分隔符**：转义那条路必须真的被走过一次，否则这一组只覆盖了简单形状。 */
  const ODD_MEMBER = 'rev:iewer\\x';

  const QUALIFIED: readonly WorkItemView[] = [
    item({
      id: 'w1',
      title: '收集竞品端点',
      status: 'in_progress',
      assigneeRef: memberRefOf(TEAM, 'researcher'),
    }),
    item({
      id: 'w2',
      title: '整理访谈记录',
      status: 'done',
      assigneeRef: memberRefOf(TEAM, 'researcher'),
    }),
    item({
      id: 'w3',
      title: '复核结论',
      assigneeRef: memberRefOf(TEAM, 'reviewer'),
      dependsOn: ['w1'],
    }),
  ];

  it('两位成员就是两张卡，名册全部对得上', () => {
    const view = viewOf(QUALIFIED);
    expect(view.stats.members).toBe(2);
    expect(view.members.map((one) => one.known)).toEqual([true, true]);
    expect(view.members.map((one) => one.id)).toEqual(['researcher', 'reviewer']);
  });

  it('分子分母落在对的人头上，不是全体 0/0', () => {
    const byId = new Map(viewOf(QUALIFIED).members.map((one) => [one.id, one]));
    expect(byId.get('researcher')?.total).toBe(2);
    expect(byId.get('researcher')?.done).toBe(1);
    expect(byId.get('researcher')?.state).toBe('working');
    expect(byId.get('reviewer')?.total).toBe(1);
    expect(byId.get('reviewer')?.state).toBe('blocked');
  });

  /**
   * **那把键一个字都不许进视图模型的任何一格。** 逐格断言会漏掉下一个新加的格子，
   * 所以按整棵视图扫——这一层的产物是纯数据，序列化得起来。
   */
  it('那把键不出现在视图模型的任何一处', () => {
    const serialized = JSON.stringify(viewOf(QUALIFIED));
    expect(serialized).not.toContain(memberRefOf(TEAM, 'researcher'));
    expect(serialized).not.toContain(memberRefOf(TEAM, 'reviewer'));
  });

  it('转录锚点拼的是成员名，与 transcript-member 那一侧对得上', () => {
    const view = viewOf(QUALIFIED);
    expect(view.tasks.find((task) => task.workId === 'w1')?.anchorRowIds).toEqual([
      'member::researcher::w1',
      'task-w1',
    ]);
  });

  it('「挡着它的那一项归谁」解回的是人名', () => {
    const activity = viewOf(QUALIFIED).members.find((one) => one.id === 'reviewer')?.activity;
    expect(activity?.kind).toBe('awaiting');
    if (activity?.kind === 'awaiting') {
      expect(activity.blockerOwner).toBe('林澈');
    }
  });

  /** 成员名里带冒号与反斜杠时照样解得回来——**转义那条路不是摆设**。 */
  it('成员名里带分隔符时仍然解得回同一位', () => {
    const view = viewOf(
      [item({ id: 'w1', status: 'in_progress', assigneeRef: memberRefOf(TEAM, ODD_MEMBER) })],
      0,
      {
        members: ['chief-editor', ODD_MEMBER],
        people: {
          'chief-editor': { displayName: '沈砚', profession: '研究主编', role: 'leader' },
          [ODD_MEMBER]: { displayName: '周稚', profession: '草稿审稿人', role: 'member' },
        },
      },
    );
    const member = view.members.find((one) => one.id === ODD_MEMBER);
    expect(member?.known).toBe(true);
    expect(member?.total).toBe(1);
  });
});

/**
 * **`memberOfRef` 回 `undefined` 的那一档**：升级前落盘的裸成员名，或者别人键空间里的
 * 一个串——**界面分不出是哪一种**。
 *
 * 这一档今天真实可达（记录只追加、原样重放，老项不会被补成新格式），而它比 round-trip
 * 那一档更容易在将来被改坏——"它看着就是个人名，印出来怎么了"是一句随时会被再说一遍
 * 的话。**不许印**：分不出就一个都不许印。
 *
 * 但"不许印那把键"与"不许认那一位"是两件事，这一组把它们分开钉：**称呼只许从名册取**。
 * 键落在名册上，那张卡照名册显示（屏幕上出现的是名册里的人名，不是那把键）；键不在名册上
 * 才退到那句「未识别」。两条一起才是完整的判据——只做后一条的话，升级前那些会话里每一位
 * 真实成员都会变成 0/0，旁边多出一堆无名卡，而那是一次凭空造出来的降级。
 */
describe('解不开的 assigneeRef：那一项照常显示，那把键不上屏', () => {
  /** 名册上没有这个 agent 名——这一档就是"本端真的说不出他是谁"。 */
  const FOREIGN = 'zoink-9f2c';
  const LEGACY_TREE: readonly WorkItemView[] = [
    item({ id: 'w1', status: 'in_progress', assigneeRef: FOREIGN }),
  ];

  it('照常出一张卡，不吞——他手上的活正在跑', () => {
    const view = viewOf(LEGACY_TREE);
    const stray = view.members.find((one) => !one.known);
    expect(stray?.total).toBe(1);
    expect(stray?.state).toBe('working');
    expect(view.stats.total).toBe(1);
  });

  it('那把键不出现在任何一个人名位置上', () => {
    const view = viewOf(LEGACY_TREE);
    for (const one of view.members) {
      expect(one.displayName.includes(FOREIGN)).toBe(false);
    }
    expect(view.leader.displayName.includes(FOREIGN)).toBe(false);
  });

  /**
   * **升级前那些会话不该整片退化。** 那时的 `ref` 就是 `params.member`——裸成员名，
   * 一个**有据可查的历史格式**，不是猜。它落在名册上时，屏幕上出现的是名册里的人名，
   * 那把键一个字都没上屏，禁令没有被绕过；而少了这一条，一位正在跑活的真实成员会显示
   * 「0/0 · 尚未分派」，旁边一张无名卡替她扛着分子——同一屏两句互相打脸。
   */
  it('落在名册上的裸键仍然归到那一位，称呼取自名册', () => {
    const view = viewOf([item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' })]);
    const member = view.members.find((one) => one.id === 'researcher');
    expect(member?.total).toBe(1);
    expect(member?.known).toBe(true);
    expect(view.stats.members).toBe(2);
  });

  /**
   * **"拆得开"不等于"认得出"。** 这几个串都长得像那把键，而没有一个是本包造出来的
   * （段数不对、悬空反斜杠、别人的键空间）。认成员身份要的是**严格逆**：解出来再编一次
   * 得与原串逐字相等。松一格的后果是把一位成员的活挂到另一位名下，而两边都不报错。
   */
  it.each([
    ['别的键空间', 'subagent:research-team:researcher'],
    ['段数不够', 'member:researcher'],
    ['段数过多', 'member:research-team:sub:researcher'],
    ['悬空反斜杠', 'member:research-team:researcher\\'],
  ])('%s 的串不当成员身份用，那把键也不上屏', (_label, ref) => {
    const view = viewOf([item({ id: 'w1', status: 'in_progress', assigneeRef: ref })]);
    const stray = view.members.find((one) => !one.known);
    expect(stray?.total).toBe(1);
    expect(stray?.displayName.includes(ref)).toBe(false);
  });
});

/**
 * **一项可以同时"等前置"和"等你回复"**，而这一层此前只说得出前半句。
 *
 * `activityOf` 先问 `waitingOf`（只认 `dependsOn`）、命中就直接返回，于是那一档的
 * `blockedKind` 一个字都没上来——屏幕上只剩「等待前置」，而 `awaiting-user` 是四种受阻里
 * **唯一一种必须人动手**的，它那句唯一可执行的下一步就此消失。
 *
 * 可达性用真实状态机走过：建 w1 → 建 w2(`dependsOn: [w1]`) → 对 w2 提交一次
 * `work_update status=blocked blockReason=awaiting-user`。
 */
describe('受阻成因在「等前置」那一档也要带出来', () => {
  const both = (blockedKind: string): readonly WorkItemView[] => [
    item({ id: 'w1', title: '收集竞品端点', status: 'in_progress', assigneeRef: 'researcher' }),
    item({
      id: 'w2',
      title: '复核结论',
      status: 'blocked',
      assigneeRef: 'reviewer',
      dependsOn: ['w1'],
      blocked: { kind: blockedKind, ref: 'req-1' },
    }),
  ];

  it('等前置 + 等用户：两件事都说得出，不是只说前一件', () => {
    const activity = viewOf(both('awaiting-user')).members.find(
      (one) => one.id === 'reviewer',
    )?.activity;
    expect(activity?.kind).toBe('awaiting');
    if (activity?.kind === 'awaiting') {
      expect(activity.blocker.workId).toBe('w1');
      expect(activity.blockedKind).toBe('awaiting-user');
    }
  });

  it('等用户与等配额在这一档同样分得开', () => {
    const kindOf = (blockedKind: string) => {
      const activity = viewOf(both(blockedKind)).members.find(
        (one) => one.id === 'reviewer',
      )?.activity;
      return activity?.kind === 'awaiting' ? activity.blockedKind : undefined;
    };
    expect(kindOf('awaiting-user')).toBe('awaiting-user');
    expect(kindOf('awaiting-quota')).toBe('awaiting-quota');
  });

  /** 运行时没给成因时**不编一个**——与 `stalled` 那一档同一条纪律。 */
  it('运行时没给成因时这个键不写', () => {
    const activity = viewOf(PENDING_DEPS).members.find((one) => one.id === 'reviewer')?.activity;
    expect(activity?.kind).toBe('awaiting');
    if (activity?.kind === 'awaiting') {
      expect(activity.blockedKind).toBeUndefined();
    }
  });

  /** 前置已经死了那一档同样带着它——两档共用一份形状，不许只补一半。 */
  it('前置已中止那一档也带着成因', () => {
    const activity = viewOf([
      item({ id: 'w1', title: '收集竞品端点', status: 'failed', assigneeRef: 'researcher' }),
      item({
        id: 'w2',
        title: '复核结论',
        status: 'blocked',
        assigneeRef: 'reviewer',
        dependsOn: ['w1'],
        blocked: { kind: 'awaiting-user', ref: 'req-1' },
      }),
    ]).members.find((one) => one.id === 'reviewer')?.activity;
    expect(activity?.kind).toBe('stranded');
    if (activity?.kind === 'stranded') {
      expect(activity.blockedKind).toBe('awaiting-user');
    }
  });
});
