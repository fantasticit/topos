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

import { teamActivityViewOf } from '@/features/conversation/model/activity/team-activity-data.js';
import type { TeamBoardData } from '@/features/conversation/model/activity/team-board-data.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { SummonPort } from '@/features/launchpad/application/use-summon.js';
import type { SummonCard } from '@/features/launchpad/model/summon-catalog.js';
import type { ServerFrame } from '@topos/core/protocol';
import type { WorkItemView } from '@topos/plugin-work/wire';
import { unknownAgentEvent } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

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

/**
 * 一件在办的都没有时面板只留一枚徽章（见「双形态」一节那三条）。**要断言面板内部的
 * 用例得先把它点开**——它们验的是"这一屏长什么样"，不是"它该不该自动出现"。
 */
function openIdlePanel(): void {
  const badge = document.querySelector('[data-team-activity-badge]');
  if (badge !== null) {
    fireEvent.click(badge);
  }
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

  /**
   * **没有在办的工作项时不自动展开**（推翻本文件原来那条「名册本身就是内容」）。
   *
   * 原判据是「这一段召唤了团队」，与有没有活儿无关：刚把团队召唤出来、一件事都还没派，
   * 面板已经占着对话区；全部干完之后它也不退场。而用户手动收起的那个状态存在组件里
   * ——面板一旦因重渲染卸载再挂载，收起就丢了，屏幕上的现象是"又自己弹开了"。
   *
   * **名册没有变成不可达**：徽章还在，点一下就开。这与通用面板那条「一条活跃条目都没
   * 有就整个不渲染」是同一条判据的两种落法——团队这一支多留一枚入口，因为名册与黑板
   * 在两件任务之间仍然有人要看。
   */
  it('一件在办的都没有时只留徽章，不自动展开', () => {
    renderTeamPanel({ tree: [] });
    expect(document.querySelector('[data-team-activity]')).toBeNull();
    expect(document.querySelector('[data-team-activity-badge]')).not.toBeNull();
  });

  it('全部落终态之后同样只留徽章——面板答的是"现在该做什么"', () => {
    renderTeamPanel({
      tree: [
        item({ id: 'w1', status: 'done', assigneeRef: 'researcher' }),
        item({ id: 'w2', status: 'cancelled', assigneeRef: 'reviewer' }),
      ],
    });
    expect(document.querySelector('[data-team-activity]')).toBeNull();
    expect(document.querySelector('[data-team-activity-badge]')).not.toBeNull();
  });

  it('徽章点一下就能把名册看回来——不自动展开不等于打不开', () => {
    renderTeamPanel({ tree: [] });

    fireEvent.click(document.querySelector('[data-team-activity-badge]') as HTMLElement);

    expect(document.querySelector('[data-team-activity]')).not.toBeNull();
    expect(document.querySelectorAll('[data-team-member]')).toHaveLength(2);
  });

  it('还有在办的工作项时照常展开——上面几条不是把面板关死了', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-team-activity]')).not.toBeNull();
  });

  /**
   * **干完的那一瞬间不许自己关掉。**
   *
   * 「没活儿不自动展开」与「正开着的时候把它收走」是两件事：最后一项落终态，恰恰是
   * 用户最想读名册、读黑板、看这一轮谁交了什么的时刻，而那一帧把面板抽走等于把他
   * 正在读的东西拿开。判据只认"用户自己收起"这一个关掉的理由。
   */
  it('开着的时候最后一项完成，面板留在原地', () => {
    const { rerender } = renderTeamPanel();
    expect(document.querySelector('[data-team-activity]')).not.toBeNull();

    rerender(
      <ActiveDock
        rows={[]}
        tree={[item({ id: 'w1', status: 'done', assigneeRef: 'researcher' })]}
        summon={summonPort()}
        board={BOARD}
      />,
    );

    expect(document.querySelector('[data-team-activity]')).not.toBeNull();
  });

  it('用户自己收起之后才塌成徽章', () => {
    const { rerender } = renderTeamPanel();

    fireEvent.click(document.querySelector('[data-team-collapse]') as HTMLElement);
    rerender(
      <ActiveDock
        rows={[]}
        tree={[item({ id: 'w1', status: 'done', assigneeRef: 'researcher' })]}
        summon={summonPort()}
        board={BOARD}
      />,
    );

    expect(document.querySelector('[data-team-activity]')).toBeNull();
    expect(document.querySelector('[data-team-activity-badge]')).not.toBeNull();
  });
});

describe('抬头与统计', () => {
  it('抬头挂着这个团队自己的标识，而不是别家产品名', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-team-activity]')?.getAttribute('data-team-id')).toBe(
      'research-team',
    );
  });

  /**
   * **抬头与团队名是两行，两行都要**（裁决更新）。抬头是通用词（这块界面是什么），
   * 团队展示名照参考图占第二行（这一段带的是谁）。断的是"第二行确实印着这个团队的
   * 展示名"这件事实，不是那句话的措辞。
   */
  it('团队展示名占第二行，不被抬头吞掉', () => {
    renderTeamPanel();
    const name = document.querySelector('[data-team-name]');
    expect(name?.getAttribute('data-team-name')).toBe('研究小组');
    // 抬头那一行里没有它——两处印同一个名字才是重复。
    expect(document.querySelector('[data-team-heading] [data-team-name]')).toBeNull();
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
    openIdlePanel();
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

describe('团队定义读不出来时的降级', () => {
  /**
   * 解析不过的 `TEAM.md` 那一档，形状照 `topos-host` 的 `summon.ts` 对坏配置的处置
   * （`lead: ''`、`members: []`，**故意**保留可见）——**没有 `people` 那张表**。
   */
  const BROKEN = summonPort({
    teams: [
      {
        kind: 'team',
        id: 'research-team',
        lead: '',
        displayName: '研究小组',
        members: [],
        source: 'package',
      },
    ],
  });

  it('不摆一张空名字的主理人卡，改摆一条说得出下一步的提示', () => {
    renderTeamPanel({ summon: BROKEN, tree: [] });
    openIdlePanel();
    expect(document.querySelector('[data-team-leader]')).toBeNull();
    expect(document.querySelector('[data-team-broken]')).not.toBeNull();
  });

  it('定义正常时不摆那条提示', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-team-broken]')).toBeNull();
    expect(document.querySelector('[data-team-leader]')).not.toBeNull();
  });

  /**
   * **`known === false` 与「名册为空」不是同一件事**（复审 finding 2）：树上带
   * `assigneeRef` 的项照样会 fail open 出成员卡（会话先用好的 `TEAM.md` 跑过、之后
   * 配置被改坏，就是这一形态）。那一刻那句「主理人与成员名单为空」紧挨着一行
   * 「成员 1」，是屏幕上的假话。
   *
   * 断的是**这两句不是同一句**，不是它们各自的措辞。
   */
  it('名册非空时那条提示换一句说法，且成员卡照常在', () => {
    renderTeamPanel({
      summon: BROKEN,
      tree: [item({ id: 'w1', status: 'in_progress', assigneeRef: 'ghost' })],
    });
    const withRoster = document.querySelector('[data-team-broken]')?.textContent ?? '';
    expect(document.querySelectorAll('[data-team-member]')).toHaveLength(1);

    cleanup();
    renderTeamPanel({ summon: BROKEN, tree: [] });
    const empty = document.querySelector('[data-team-broken]')?.textContent ?? '';
    expect(document.querySelectorAll('[data-team-member]')).toHaveLength(0);

    expect(withRoster).not.toBe('');
    expect(withRoster).not.toBe(empty);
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

  /** 与成员卡、详情卡同一套：屏幕上只出短号，完整标题进 `title`（照参考图那句摘要）。 */
  it('提示条只出短号，完整标题在 title 里', () => {
    renderTeamPanel();
    const bar = document.querySelector('[data-team-hint]');
    expect(bar?.textContent ?? '').toContain('t3');
    expect(bar?.textContent ?? '').not.toContain('复核结论');
    expect(bar?.getAttribute('title') ?? '').toContain('复核结论');
  });

  /**
   * **短号与后面的汉字之间要有一个空格**：`t3正在等待…` 里拉丁字母紧贴汉字读起来像一个
   * 词，而同一个面板的成员卡那行是「正在执行 t1」（有空格）——一屏两种排版。
   */
  it('短号后面不与汉字粘连', () => {
    renderTeamPanel();
    const text = document.querySelector('[data-team-hint]')?.textContent ?? '';
    expect(text).toContain('t3 ');
  });

  /**
   * **图例与提示条对受阻用同一个词。**
   *
   * 两处都由 `phase === 'blocked'` 派生，却各写各的措辞——此前图例说「等待前置」而提示条
   * 说「正在等待前置工作项」、成员卡说「受阻」，**同一个产品里同一个状态三个说法**，
   * 而其中「等待前置」对四种成因里的三种是字面错误（一项在等用户拍板的工作项被说成
   * "在等别的工作项"）。
   *
   * **这一条不断文案**：期望值是从派生层那一份 `label` 现取的（与
   * `active-dock-panel.test.tsx` 拿 `processState('blocked')` 对拍是同一个路数），
   * 一次正常的措辞调整只要两处一起改就照样绿。它守的是**两处不许分岔**——
   * 单改任意一处，这条当场红。
   */
  it('图例与提示条对受阻用同一个词，不许分岔', () => {
    renderTeamPanel();
    const word =
      teamActivityViewOf({ card: TEAM, tree: TREE, unread: 0 }).progress.find(
        (segment) => segment.id === 'blocked',
      )?.label ?? '';
    expect(word).not.toBe('');
    expect(document.querySelector('[data-progress-legend="blocked"]')?.textContent ?? '').toContain(
      word,
    );
    expect(document.querySelector('[data-team-hint]')?.textContent ?? '').toContain(word);
  });

  /**
   * **哨兵，不是区分力断言**（照本仓既有的写法如实标注）：措辞本身机检不了
   * （`topos/no-presentation-assertion` 禁止断言文案），这一条只钉住那两格**存在**、
   * 且档位标识是 `blocked`。上面那条才有区分力。
   */
  it('受阻那一档在图例与提示条上各占一格', () => {
    renderTeamPanel();
    expect(document.querySelector('[data-progress-legend="blocked"]')).not.toBeNull();
    expect(document.querySelector('[data-team-hint]')?.getAttribute('data-hint-kind')).toBe(
      'blocked',
    );
  });

  it('一项工作项都没有时不摆提示条', () => {
    renderTeamPanel({ tree: [] });
    expect(document.querySelector('[data-team-hint]')).toBeNull();
  });

  /**
   * **同一屏上的三处数字必须说同一件事。**
   *
   * 团队全军覆没那一刻，`stats` 写「0/2 已交付」、图例写「已交付 0 · 已中止 2」，
   * 而提示条此前说「全部工作项已交付」——它是这块面板上唯一一句总结全局的话，用户
   * 据此收工。这一条把三处钉在一起断，单修派生层而漏了这一屏就红。
   */
  it('全军覆没时提示条与统计不打架', () => {
    renderTeamPanel({
      tree: [
        item({ id: 'w1', status: 'failed', assigneeRef: 'researcher' }),
        item({ id: 'w2', status: 'cancelled', assigneeRef: 'researcher' }),
      ],
    });
    openIdlePanel();
    expect(document.querySelector('[data-team-hint]')?.getAttribute('data-hint-kind')).toBe(
      'stopped',
    );
    expect(document.querySelector('[data-team-stat="done"]')?.getAttribute('data-value')).toBe('0');
    expect(document.querySelector('[data-progress-legend="stopped"]')).not.toBeNull();
  });

  it('每一项都交付了才是 settled 那一档', () => {
    renderTeamPanel({
      tree: [
        item({ id: 'w1', status: 'done', assigneeRef: 'researcher' }),
        item({ id: 'w2', status: 'done', assigneeRef: 'reviewer' }),
      ],
    });
    openIdlePanel();
    expect(document.querySelector('[data-team-hint]')?.getAttribute('data-hint-kind')).toBe(
      'settled',
    );
  });

  /**
   * 走规范路径建出来的串行依赖（两项都 `pending` + `dependsOn`）落受阻那一档，
   * **而且一屏之内三处一起动**：提示条、图例那一格的计数、依赖图节点上的档位。
   * 只改其中一处，屏幕上就会出现「t2 受阻」紧挨着「受阻 0」。
   */
  it('pending + 未满足的 dependsOn 落受阻档，一屏三处一起动', () => {
    renderTeamPanel({
      tree: [
        item({ id: 'w1', title: '收集竞品端点', assigneeRef: 'researcher' }),
        item({ id: 'w2', title: '复核结论', assigneeRef: 'reviewer', dependsOn: ['w1'] }),
      ],
    });
    expect(document.querySelector('[data-team-hint]')?.getAttribute('data-hint-kind')).toBe(
      'blocked',
    );
    expect(
      document.querySelector('[data-progress-segment="blocked"]')?.getAttribute('data-count'),
    ).toBe('1');
    expect(document.querySelector('[data-dag-node="w2"]')?.getAttribute('data-task-phase')).toBe(
      'blocked',
    );
    // 对照组：没有前置压着的那一项仍然是「未开始」——两档必须分得开。
    expect(document.querySelector('[data-dag-node="w1"]')?.getAttribute('data-task-phase')).toBe(
      'pending',
    );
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
    ).toBe('blocked');
  });

  /**
   * **受阻但说不出在等什么的那一档，不许显示成「未开始」**（复审 Critical）。
   *
   * 实测形态：同一块面板里成员卡说「未开始」，而进度图例说「等待前置 1」、提示条说
   * 「t1 正在等待前置工作项」——三句话里错的那一句，恰好把唯一需要用户动手的那一项
   * 说成了"还没轮到"。断在档位上，不断那三个词。
   */
  it('等用户拍板的成员卡落 stalled 档，且与进度那一档不矛盾', () => {
    renderTeamPanel({
      tree: [
        item({
          id: 'w1',
          title: '确认投放口径',
          status: 'blocked',
          assigneeRef: 'researcher',
          blocked: { kind: 'awaiting-user', ref: 'req-1' },
        }),
      ],
    });
    const card = document.querySelector('[data-team-member="researcher"]');
    expect(card?.getAttribute('data-member-state')).toBe('stalled');
    expect(card?.getAttribute('data-member-state')).not.toBe('pending');
    expect(document.querySelector('[data-progress-segment="pending"]')).toBeNull();
  });

  /**
   * **四种受阻在成员卡上不再逐字同形。**
   *
   * `WorkBlockedView.kind` 协议次版本 8 就在线上，而派生层此前没取——于是「它在等你」
   * （`awaiting-user`，四种里唯一一种必须人动手的）与「它在等配额」在屏幕上一模一样，
   * 一句可执行的下一步都没有。断的是 `data-blocked-kind`，不是那几个词。
   */
  it('等用户拍板与等配额在成员卡上分得开', () => {
    const kindOf = (blockedKind: string) => {
      cleanup();
      renderTeamPanel({
        tree: [
          item({
            id: 'w1',
            status: 'blocked',
            assigneeRef: 'researcher',
            blocked: { kind: blockedKind },
          }),
        ],
      });
      return document
        .querySelector('[data-team-member="researcher"] [data-member-activity]')
        ?.getAttribute('data-blocked-kind');
    };
    expect(kindOf('awaiting-user')).toBe('awaiting-user');
    expect(kindOf('awaiting-quota')).toBe('awaiting-quota');
  });

  /**
   * **前置已经永久死了，不能再说「等待前置」。** 那一档的正当性逐字写着"前置一 `done`
   * 它就就绪"；前置 `failed` 之后它永远不会往前走，唯一出路是豁免那条依赖。
   */
  it('前置已中止的那一位不落「等待前置」档', () => {
    renderTeamPanel({
      tree: [
        item({ id: 'w1', title: '收集竞品端点', status: 'failed', assigneeRef: 'researcher' }),
        item({ id: 'w2', title: '复核结论', assigneeRef: 'reviewer', dependsOn: ['w1'] }),
      ],
    });
    const card = document.querySelector('[data-team-member="reviewer"]');
    expect(card?.getAttribute('data-member-state')).toBe('stranded');
    expect(card?.getAttribute('data-member-state')).not.toBe('blocked');
    expect(
      document
        .querySelector('[data-team-member="reviewer"] [data-member-activity]')
        ?.getAttribute('data-activity-kind'),
    ).toBe('stranded');
  });

  /**
   * **一项可以既等前置、又等你回复，而屏幕上此前只说得出前一件。**
   *
   * 成因在这一档被整个丢掉：`activityOf` 先命中「等前置」就直接返回，`data-blocked-kind`
   * 因此不在场，那句唯一可执行的下一步（`awaiting-user` 是四种受阻里唯一一种必须人动手
   * 的）跟着一起消失。断的是那个属性，不是那几个词。
   */
  it('等前置的那一位同样说得出运行时报的成因', () => {
    renderTeamPanel({
      tree: [
        item({ id: 'w1', title: '收集竞品端点', status: 'in_progress', assigneeRef: 'researcher' }),
        item({
          id: 'w2',
          title: '复核结论',
          status: 'blocked',
          assigneeRef: 'reviewer',
          dependsOn: ['w1'],
          blocked: { kind: 'awaiting-user', ref: 'req-1' },
        }),
      ],
    });
    const activity = document.querySelector('[data-team-member="reviewer"] [data-member-activity]');
    expect(activity?.getAttribute('data-activity-kind')).toBe('awaiting');
    expect(activity?.getAttribute('data-blocked-kind')).toBe('awaiting-user');
  });

  /**
   * **那句下一步真的多说了一句，不只是属性上多了一档。**
   *
   * 断的是"这两档的退路文本不同"，**不是那句话本身长什么样**：`awaiting-user` 是四种
   * 受阻里唯一一种带下一步的，所以它与任何一个不带下一步的成因**必然**不同形。措辞
   * 怎么改这一条都不该红，而把那一句删掉当场红。
   */
  it('等前置 + 等用户比等前置 + 等配额多说一句下一步', () => {
    const hintOf = (blockedKind: string) => {
      cleanup();
      renderTeamPanel({
        tree: [
          item({
            id: 'w1',
            title: '收集竞品端点',
            status: 'in_progress',
            assigneeRef: 'researcher',
          }),
          item({
            id: 'w2',
            title: '复核结论',
            status: 'blocked',
            assigneeRef: 'reviewer',
            dependsOn: ['w1'],
            blocked: { kind: blockedKind, ref: 'req-1' },
          }),
        ],
      });
      return document
        .querySelector('[data-team-member="reviewer"] [data-member-activity]')
        ?.getAttribute('title');
    };
    const awaitingUser = hintOf('awaiting-user');
    const awaitingQuota = hintOf('awaiting-quota');
    expect(awaitingUser).not.toBe(awaitingQuota);
    // 多说的那一句是**追加**在同一句话后面的，不是换掉它——短号那半句必须还在。
    expect(awaitingUser?.startsWith(awaitingQuota ?? '')).toBe(true);
    expect((awaitingUser ?? '').length).toBeGreaterThan((awaitingQuota ?? '').length);
  });

  /** 走规范路径建出来的串行依赖：后一位是「等待前置」，不是「未开始」。 */
  it('pending + 未满足的 dependsOn 的那一位落等待前置档', () => {
    renderTeamPanel({
      tree: [
        item({ id: 'w1', title: '收集竞品端点', assigneeRef: 'researcher' }),
        item({ id: 'w2', title: '复核结论', assigneeRef: 'reviewer', dependsOn: ['w1'] }),
      ],
    });
    const stateOf = (id: string) =>
      document.querySelector(`[data-team-member="${id}"]`)?.getAttribute('data-member-state');
    expect(stateOf('reviewer')).toBe('blocked');
    // 对照组：没有前置压着的那一位才是「未开始」——两档必须分得开。
    expect(stateOf('researcher')).toBe('pending');
  });

  it('手上只剩失败项的成员不显示成已完成', () => {
    renderTeamPanel({ tree: [item({ id: 'w1', status: 'failed', assigneeRef: 'researcher' })] });
    openIdlePanel();
    const card = document.querySelector('[data-team-member="researcher"]');
    expect(card?.getAttribute('data-member-state')).toBe('stopped');
    expect(card?.getAttribute('data-member-done')).toBe('0');
    expect(card?.getAttribute('data-member-total')).toBe('1');
  });

  /**
   * **一位一项都没分到的成员，卡片不是按钮**（评审 finding 4）。
   *
   * 此前一律渲染成 `<Button>`，而那时 `anchorRowId` 整个不写：点它 DOM 一动不动、
   * 连「定位不到」那条提示都不出——**而砍掉参考图两枚按钮的理由正是"点了什么都不发生的
   * 按钮比少一枚更糟"**。
   */
  it('没有可滚到的转录行时，成员卡不是交互元素', () => {
    renderTeamPanel({ tree: [] });
    openIdlePanel();
    const cards = [...document.querySelectorAll('[data-team-member]')];
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.getAttribute('data-member-interactive')).toBe('false');
    }
  });

  it('有活在身的成员仍然点得动', () => {
    renderTeamPanel();
    expect(
      document
        .querySelector('[data-team-member="researcher"]')
        ?.getAttribute('data-member-interactive'),
    ).toBe('true');
  });

  /**
   * 点一张非交互的卡**什么都不该发生**——尤其不该摆出那条「不在对话记录中」的提示：
   * 对一位一项都没分到的成员，那句话是错的。
   */
  it('点非交互的成员卡不会摆出定位失败提示', () => {
    renderTeamPanel({ tree: [] });
    openIdlePanel();
    fireEvent.click(document.querySelector('[data-team-member="reviewer"]') as HTMLElement);
    expect(document.querySelector('[data-team-missing]')).toBeNull();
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

describe('短号当屏可解析（D8 第二条）', () => {
  /**
   * **每一处单独出现的短号都必须带 `title`**：依赖图区被折叠时，那张「短号 ↔ 标题」
   * 的对应表就没了，`title` 是那一刻唯一的退路。断言逐个比对 `title` 里确实含着那一项
   * 的完整标题——只断"有 title 属性"的话，一个 `title={code}` 的实现照样绿。
   */
  it('屏幕上每一处短号都在一个 title 里给出了完整标题', () => {
    renderTeamPanel();
    const titleOf: Readonly<Record<string, string>> = {
      t1: '收集竞品端点',
      t2: '整理访谈记录',
      t3: '复核结论',
    };
    const codes = [...document.querySelectorAll('[data-task-code]')];
    expect(codes.length).toBeGreaterThan(0);
    for (const node of codes) {
      const code = node.getAttribute('data-task-code') ?? '';
      const ref = node.closest('[data-task-ref]');
      expect(ref).not.toBeNull();
      /*
       * 断的是**这两样都在**（短号 + 那一项的完整标题），不是它们之间那点连接措辞
       * ——一次正常的措辞调整不该把用例改红（`rules/user-facing-copy.md` 末节）。
       * 区分力仍然满格：去掉 `title` 属性、或写成 `title={code}`，两条都当场红。
       */
      const hint = ref?.getAttribute('title') ?? '';
      expect(hint).toContain(code);
      expect(hint).toContain(titleOf[code] ?? '');
    }
  });

  /**
   * **成员卡上的分派徽章只出短号**（照参考图）：各带一遍完整标题会把第三行撑成
   * 「主理人分派 t1 收集竞品端点 t2 整理访谈记录」，而参考图的紧凑度正是靠短号与
   * 依赖图区那个引用关系换来的。
   */
  it('成员卡的分派徽章只出短号，不再各带一遍标题', () => {
    renderTeamPanel();
    const badges = [
      ...document.querySelectorAll('[data-team-member="researcher"] [data-task-ref]'),
    ];
    expect(badges).toHaveLength(2);
    for (const badge of badges) {
      expect(badge.querySelector('[data-task-title]')).toBeNull();
    }
  });

  /** 详情卡的上下游同理，照参考图那句「… · 等待 t1、t2」。 */
  it('详情卡的上游只出短号', () => {
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-dag-node="w3"]') as HTMLElement);
    const upstream = document.querySelector('[data-detail-upstream] [data-task-ref]');
    expect(upstream?.querySelector('[data-task-code]')?.getAttribute('data-task-code')).toBe('t1');
    expect(upstream?.querySelector('[data-task-title]')).toBeNull();
  });

  /**
   * **依赖图节点是那张对应表本身，两行不动。** 它红了就说明单短号那几处失去了当屏
   * 解析的依据——这一条与上面三条是一套，不能只留一半。
   */
  it('依赖图节点仍是短号 + 标题两行', () => {
    renderTeamPanel();
    const node = document.querySelector('[data-dag-node="w1"] [data-task-ref]');
    expect(node?.querySelector('[data-task-code]')?.getAttribute('data-task-code')).toBe('t1');
    expect(node?.querySelector('[data-task-title]')?.textContent).toBe('收集竞品端点');
  });

  /** 成员卡第二行同样只出短号，完整标题进 `title`。 */
  it('成员卡第二行的短号靠 title 解析', () => {
    renderTeamPanel();
    const line = document.querySelector('[data-team-member="researcher"] [data-member-activity]');
    // 屏幕上只有短号，完整标题只在 `title` 里——这两句合起来就是新契约本身。
    expect(line?.textContent ?? '').toContain('t1');
    expect(line?.textContent ?? '').not.toContain('收集竞品端点');
    expect(line?.getAttribute('title') ?? '').toContain('收集竞品端点');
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

  /**
   * 参考图那个 `·` 分隔的是「归属 X」与「等待 t1」两个**肯定**陈述。无条件渲染的话，
   * 一项既没分派、又无前置时得到「尚未分派给成员 · 无前置工作项」——两句否定句中间
   * 架着一个分隔符（评审 finding 7）。
   */
  it('既没分派又无前置时，那一行不出现悬空的间隔点', () => {
    renderTeamPanel({ tree: [item({ id: 'w1', status: 'in_progress', assignee: 'self' })] });
    // `data-count` 在内层 `[data-detail-upstream]` 上，断 `[data-detail-owner]` 没有它
    // 是一条恒真的死断言（复审 finding 5b），删掉——下面这条才有区分力。
    expect(document.querySelector('[data-detail-owner]')?.textContent ?? '').not.toContain('·');
  });

  /**
   * **「未分派 + 有前置」这一档比上面那一档常见**（复审 finding 5c）：上一版按
   * 「两边都是肯定陈述」判，于是这里变成「尚未分派给成员 等待 t1」——两句之间只剩一个
   * 4px 的 gap、没有分隔符。
   */
  it('未分派但有前置时，那个间隔点仍然在', () => {
    renderTeamPanel({
      tree: [
        item({ id: 'w1', status: 'in_progress', assignee: 'self' }),
        item({
          id: 'w2',
          status: 'blocked',
          assignee: 'self',
          dependsOn: ['w1'],
          blocked: { kind: 'awaiting-dependency', ref: 'w1' },
        }),
      ],
    });
    fireEvent.click(document.querySelector('[data-dag-node="w2"]') as HTMLElement);
    const row = document.querySelector('[data-detail-owner]');
    expect(row?.querySelector('[data-detail-upstream]')?.getAttribute('data-count')).toBe('1');
    expect(row?.textContent ?? '').toContain('·');
  });

  it('两边都是肯定陈述时那个间隔点在', () => {
    renderTeamPanel();
    fireEvent.click(document.querySelector('[data-dag-node="w3"]') as HTMLElement);
    expect(document.querySelector('[data-detail-owner]')?.textContent ?? '').toContain('·');
  });

  it('一项工作项都没有时不摆详情卡', () => {
    renderTeamPanel({ tree: [] });
    expect(document.querySelector('[data-team-task-detail]')).toBeNull();
  });

  /**
   * **对被裁剪掉的前置不许主动断言「无前置工作项」。**
   *
   * `nodesOf` 把 `dependsOn` 按"这棵树上解析得到"过滤（依赖图不画悬空边，那一条是
   * 对的），但这一格此前因此落到 `empty` 分支，对着一项确实卡在前置上的工作说它没有
   * 前置——面板自己的规矩是"说不出就不编"，不是编反话。
   *
   * **不断那句话本身**（`topos/no-presentation-assertion`）：断的是这一格与"真的一条
   * 前置都没有"那一档**说的不是同一句**，且两档都不是空白。
   */
  it('前置被裁剪掉时，那一格与「真的没有前置」说的不是同一句', () => {
    renderTeamPanel({
      tree: [item({ id: 'w1', status: 'in_progress', assignee: 'self', dependsOn: ['ghost'] })],
    });
    const trimmed = document.querySelector('[data-detail-upstream]')?.textContent ?? '';
    cleanup();
    renderTeamPanel({
      tree: [item({ id: 'w1', status: 'in_progress', assigneeRef: 'researcher' })],
    });
    const none = document.querySelector('[data-detail-upstream]')?.textContent ?? '';
    expect(trimmed).not.toBe('');
    expect(none).not.toBe('');
    expect(trimmed).not.toBe(none);
  });
});

/**
 * **面板与转录之间那份契约，端到端地钉一遍。**
 *
 * 此前这一组用 `document.createElement` **手工造出** `member::researcher::w1` 再断言
 * 滚过去了——**测试造了个假世界**：那个锚点在真实转录里只由 `member.started` 建出来，
 * 而一条 `pending` / 被 `hold` 压着的成员项等不到那一帧。于是面板给的锚点在生产上
 * **必然**落空，而用例是绿的。
 *
 * 现在两侧都走真货：转录行由 `applyFrame` 从同一棵树投影出来，DOM 由 `TranscriptPane`
 * 渲染（它内部就是 `TaskListCard` / `TeamBoard`），面板吃同一棵树。
 */
describe('点一下滚到转录对应行', () => {
  function frameOf(seq: number, event: object): ServerFrame {
    return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event } as never as ServerFrame;
  }

  /** 树先发一帧增量；`started` 里那几位随后各发一帧 `member.started`。 */
  function transcriptOf(
    tree: readonly WorkItemView[],
    started: readonly { member: string; workItemId: string }[] = [],
  ) {
    let state = applyFrame(
      emptyTranscript(),
      frameOf(1, unknownAgentEvent(WORK_DELTA_EVENT, { type: WORK_DELTA_EVENT, added: tree })),
    );
    started.forEach((one, index) => {
      state = applyFrame(
        state,
        frameOf(index + 2, {
          type: 'member.started',
          member: one.member,
          workItemId: one.workItemId,
          expert: 'researcher',
          task: '领到的活',
        }),
      );
    });
    return state;
  }

  function renderBoth(
    tree: readonly WorkItemView[],
    started: readonly { member: string; workItemId: string }[] = [],
  ) {
    const transcript = transcriptOf(tree, started);
    render(<TranscriptPane transcript={transcript} session={undefined} />);
    renderTeamPanel({ tree });
    return transcript;
  }

  function watch(rowId: string) {
    const target = document.querySelector(`[data-dock-target="${rowId}"]`);
    expect(target).not.toBeNull();
    const scrollIntoView = vi.fn();
    (target as HTMLElement).scrollIntoView = scrollIntoView;
    return scrollIntoView;
  }

  /** 这一位真的跑起来了：成员行在场，任务行已被 `withoutTaskRowOf` 撤掉。 */
  it('成员执行体已经起跑时，点成员卡滚到这一位那一行', () => {
    renderBoth(TREE, [{ member: 'researcher', workItemId: 'w1' }]);
    const scrollIntoView = watch('member::researcher::w1');
    fireEvent.click(document.querySelector('[data-team-member="researcher"]') as HTMLElement);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
  });

  /**
   * **还没开工的那一档：`member::…` 在 DOM 里根本不存在，而正确的锚点就在同一屏上。**
   *
   * `transcript-work.ts` 的 `representedByOwnCard` 专门为此保留了 `task-<id>` 行
   * （"有就让位，没有就先由任务行替它站着"）。面板此前不去要那个锚点，于是三档降级
   * 全部落空——而三期之后能长期停在 `pending` 的恰恰是「那个人正忙」与「被 `hold`
   * 压着」两大类，是常态。
   */
  it('还没开工的成员项照样点得动——落在清单卡那一行上', () => {
    renderBoth([item({ id: 'w1', title: '收集竞品端点', assigneeRef: 'researcher' })]);
    // 契约本身：这一刻成员行**不存在**，此前的用例正是把它手工造了出来。
    expect(document.querySelector('[data-dock-target="member::researcher::w1"]')).toBeNull();
    const scrollIntoView = watch('task-w1');
    fireEvent.click(document.querySelector('[data-team-member="researcher"]') as HTMLElement);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(document.querySelector('[data-team-missing]')).toBeNull();
  });

  it('点依赖图上还没开工的节点同样滚得到', () => {
    renderBoth([
      item({ id: 'w1', title: '收集竞品端点', assigneeRef: 'researcher' }),
      item({ id: 'w2', title: '复核结论', assigneeRef: 'reviewer', dependsOn: ['w1'] }),
    ]);
    const scrollIntoView = watch('task-w2');
    fireEvent.click(document.querySelector('[data-dag-node="w2"]') as HTMLElement);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
  });

  it('转录里两个候选都没有时才摆那条提示，不静默失败', () => {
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
