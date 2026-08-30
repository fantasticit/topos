/**
 * **四类共用同一套卡片语法。**
 *
 * 面板此前是一个扁平模板：图标、标题、徽章、状态词挤在同一行，四类套同一份。这一轮
 * 改成一条条目一张卡，四类填的是**同一组格子、位置恒定**——「扫一眼就知道去哪儿找
 * 状态」是这次的验收判据之一，而那句话只有在四类的槽位顺序一致时才成立。
 *
 * 判据一律落在 `data-*` 与**结构顺序**上，不断言文案、不断言样式（CLAUDE.md；
 * `topos/no-presentation-assertion` 机检着这条）。措辞改动靠人读，不靠断言。
 *
 * 面板的老行为（空则不渲染、切会话不残留、点击导航、窄窗口折叠）在
 * `active-dock-panel.test.tsx` 里，那份一个字都没动；依赖与进度在
 * `active-dock-activity-panel.test.tsx` 里，同样没动。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ActiveDock } from '@/../test/ui/fixtures/dock.js';
import { taskToneOf } from '@/ui/view-helpers.js';
import type { GuiRow } from '@/../test/ui/fixtures/dock.js';
import type { WorkItemView } from '@topos/core/protocol';

const WIDE_VIEWPORT = 1600;

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: WIDE_VIEWPORT,
  });
});

afterEach(cleanup);

/**
 * 卡片语法的那几格。**顺序就是这份用例要守的东西**，所以写成一张有序的表，
 * 而不是逐个 `querySelector`——逐个查只证明"它在"，证明不了"它在该在的位置"。
 */
const SLOT_ATTRS = [
  'data-dock-row-avatar',
  'data-dock-row-title',
  'data-dock-row-kind',
  'data-dock-row-badge',
  'data-dock-row-status',
] as const;

/** 一张卡上这几格按**文档顺序**排出来的样子。`querySelectorAll` 保证文档顺序。 */
function slotOrderOf(card: Element): readonly string[] {
  const selector = SLOT_ATTRS.map((attr) => `[${attr}]`).join(',');
  return [...card.querySelectorAll(selector)].map(
    (node) => SLOT_ATTRS.find((attr) => node.hasAttribute(attr)) ?? '',
  );
}

function cardsOf(): readonly Element[] {
  return [...document.querySelectorAll('[data-active-dock-list] > [data-dock-kind]')];
}

const fourKinds: readonly GuiRow[] = [
  {
    id: '@topos/plugin-work:task:t1',
    kind: 'task',
    seq: 1,
    frozen: false,
    preview: '注册插件',
    status: 'blocked',
  },
  {
    id: 'subagent-s1',
    kind: 'subagent',
    seq: 2,
    frozen: false,
    name: 'researcher',
    status: 'running',
  },
  {
    id: 'member::侦查手::m1',
    kind: 'member',
    seq: 3,
    frozen: false,
    name: '侦查手',
    expert: 'researcher',
    status: 'running',
  },
  {
    id: 'workflow-1',
    kind: 'workflow',
    seq: 4,
    frozen: false,
    name: '发布流程',
    status: 'running',
  },
];

function itemOf(overrides: Partial<WorkItemView> & { readonly id: string }): WorkItemView {
  return {
    title: `工作项 ${overrides.id}`,
    status: 'in_progress',
    scope: 'session',
    assignee: 'self',
    ...overrides,
  };
}

describe('活动面板：四类共用一套卡片语法', () => {
  it('四类各占一张卡，卡上标着自己是哪一类', () => {
    render(<ActiveDock rows={fourKinds} />);
    expect(cardsOf().map((card) => card.getAttribute('data-dock-kind'))).toEqual([
      'task',
      'subagent',
      'member',
      'workflow',
    ]);
  });

  /**
   * **这条是本轮的主断言。** 四类的槽位顺序必须逐字相同——身份章、主标题、类别、
   * 状态。任何一类把状态挪到别处、或漏掉类别那一格，这里当场红。
   */
  it('四类的槽位顺序完全一致，状态恒在同一处', () => {
    render(<ActiveDock rows={fourKinds} />);
    const orders = cardsOf().map(slotOrderOf);
    expect(orders).toHaveLength(4);
    for (const order of orders) {
      expect(order).toEqual([
        'data-dock-row-avatar',
        'data-dock-row-title',
        'data-dock-row-kind',
        'data-dock-row-status',
      ]);
    }
  });

  it('执行者那枚徽章插在类别与状态之间，不打乱其余槽位', () => {
    render(<ActiveDock rows={[{ ...(fourKinds[0] as GuiRow), assignee: 'job' }]} />);
    expect(slotOrderOf(cardsOf()[0] as Element)).toEqual([
      'data-dock-row-avatar',
      'data-dock-row-title',
      'data-dock-row-kind',
      'data-dock-row-badge',
      'data-dock-row-status',
    ]);
  });

  /**
   * 依赖与定位失败两格挂在卡的下半部分，**在那个可点按钮之后**——既有用例用
   * `[data-dock-row=…] ~ [data-dock-row-missing]` 与 `parentElement` 查这层关系，
   * 卡片化不许把它们挪进按钮里。
   */
  it('依赖与定位失败两格是可点按钮的后继兄弟，仍在同一张卡里', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'pending' }),
      itemOf({ id: 't3', status: 'blocked', dependsOn: ['t1'] }),
    ];
    render(<ActiveDock rows={[]} tree={tree} />);
    fireEvent.click(
      document.querySelector('[data-dock-row="@topos/plugin-work:task:t3"]') as HTMLElement,
    );

    const card = document
      .querySelector('[data-dock-row="@topos/plugin-work:task:t3"]')
      ?.closest('[data-dock-kind]') as Element;
    expect(card.querySelector('[data-dock-row="@topos/plugin-work:task:t3"]')).not.toBeNull();
    expect(card.querySelector('[data-dock-row] ~ [data-dock-row-depends]')).not.toBeNull();
    expect(card.querySelector('[data-dock-row] ~ [data-dock-row-missing]')).not.toBeNull();
  });
});

describe('活动面板：类别与执行者不说两遍同一句话', () => {
  /**
   * 一条成员工作项的执行者恒为「团队成员」，与它的类别词逐字相同
   * （`active-dock.ts` 的 `DOCK_KIND_LABELS` 特意让两处对得上）。同一张卡上把同一件事
   * 说两遍，读者会去找那个并不存在的差别。
   *
   * **对拍两处渲染出的文本，不断言那个词本身**——措辞改了这条用例不该红。
   */
  it('执行者与类别说同一句话时，只留类别那一格', () => {
    const tree = [itemOf({ id: 'm1', assignee: 'topos.team.member' })];
    render(<ActiveDock rows={[]} tree={tree} />);
    const card = cardsOf()[0] as Element;
    expect(card.getAttribute('data-dock-kind')).toBe('member');
    expect(card.querySelector('[data-dock-row-kind]')).not.toBeNull();
    expect(card.querySelector('[data-dock-row-badge]')).toBeNull();
  });

  it('执行者说的是另一件事时，两格都在，且内容不同', () => {
    const tree = [itemOf({ id: 't1', assignee: 'job' })];
    render(<ActiveDock rows={[]} tree={tree} />);
    const card = cardsOf()[0] as Element;
    const kind = card.querySelector('[data-dock-row-kind]')?.textContent;
    const badge = card.querySelector('[data-dock-row-badge]')?.textContent;
    expect(kind).not.toBe('');
    expect(badge).not.toBe('');
    expect(badge).not.toBe(kind);
  });

  /**
   * 子代理那一档同样会撞（执行者恒为「子代理」）。分开写一条是因为两档走的是
   * `ASSIGNEE_LABELS` 里不同的两行，其中一行漂了另一行不会跟着漂。
   */
  it('子代理那一档同样只留一格', () => {
    const tree = [itemOf({ id: 's1', assignee: 'topos.subagent' })];
    render(<ActiveDock rows={[]} tree={tree} />);
    const card = cardsOf()[0] as Element;
    expect(card.getAttribute('data-dock-kind')).toBe('subagent');
    expect(card.querySelector('[data-dock-row-badge]')).toBeNull();
  });
});

describe('活动面板：抬头与无障碍名', () => {
  /**
   * **面板要有一个抬头。** 此前没有：一列卡片直接贴在进度条下面，第一次打开这个产品的
   * 人无从知道这一栏在讲什么。
   *
   * 断言落在「有这一格、且它不是空的」，**不断言它写着哪几个字**——措辞改进不该让用例
   * 红（`topos/no-presentation-assertion`）。变异检验记录：把这一格整个删掉，此前
   * 十一份面板用例一条都不红。
   */
  it('面板有一个非空的抬头', () => {
    render(<ActiveDock rows={fourKinds} />);
    const heading = document.querySelector('[data-active-dock] [data-dock-heading]');
    expect(heading).not.toBeNull();
    expect((heading?.textContent ?? '').trim().length).toBeGreaterThan(0);
  });

  /** 工作项树还没发来基线帧时进度那一格不摆，但抬头照样在——那一格答的不是进度。 */
  it('没有进度可报时抬头仍然在', () => {
    render(<ActiveDock rows={fourKinds} />);
    expect(document.querySelector('[data-dock-progress]')).toBeNull();
    expect(document.querySelector('[data-dock-heading]')).not.toBeNull();
  });

  /**
   * 折叠成徽章那一档，屏幕上只剩一个数字——**它的无障碍名是那一刻唯一说得清
   * 「这是什么、点了会怎样」的东西**，不许是空的，也不许只是把那个数字念一遍。
   */
  it('折叠徽章的无障碍名比它显示的那个数字说得多', () => {
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 800,
    });
    render(<ActiveDock rows={fourKinds} />);
    const badge = document.querySelector('[data-active-dock-badge]');
    const label = badge?.getAttribute('aria-label') ?? '';
    expect(label.length).toBeGreaterThan(0);
    expect(label).not.toBe(badge?.textContent);
  });

  it('窄窗口下的收起按钮有非空的无障碍名', () => {
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 800,
    });
    render(<ActiveDock rows={fourKinds} />);
    fireEvent.click(document.querySelector('[data-active-dock-badge]') as HTMLElement);
    const collapse = document.querySelector('[data-active-dock-collapse]');
    expect((collapse?.getAttribute('aria-label') ?? '').length).toBeGreaterThan(0);
  });

  it('宽窗口也始终显示收起按钮，收起后可从徽章恢复面板', () => {
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 1440,
    });
    render(<ActiveDock rows={fourKinds} />);

    const collapse = document.querySelector('[data-active-dock-collapse]');
    expect(collapse).not.toBeNull();
    fireEvent.click(collapse as HTMLElement);
    expect(document.querySelector('[data-active-dock]')).toBeNull();

    const badge = document.querySelector('[data-active-dock-badge]');
    expect(badge).not.toBeNull();
    fireEvent.click(badge as HTMLElement);
    expect(document.querySelector('[data-active-dock]')).not.toBeNull();
  });
});

describe('活动面板：状态徽章的色调按状态走', () => {
  /**
   * **与转录里任务行同一个函数**（`taskToneOf`），面板不新建一张「状态 → 颜色」的表。
   * 受阻要在一屏里跳出来，而「待办」落中性档——它本来就不该抢眼。
   *
   * **只列得出三档，不是漏了**：`taskToneOf` 另外两档（绿 = 已完成、红 = 失败）对应的
   * 状态都是终态，而终态的条目根本不进面板（`isDoneStatus`）。列一条 `failed` 进来会
   * 得到一张不存在的卡——那是在测一件这块界面上不会发生的事。
   */
  it.each([
    ['blocked', '@topos/plugin-work:task:b'],
    ['in_progress', '@topos/plugin-work:task:r'],
    ['pending', '@topos/plugin-work:task:p'],
  ])('status=%s 的卡片，状态徽章取 taskToneOf 的那一档', (status, id) => {
    const row: GuiRow = { id, kind: 'task', seq: 1, frozen: false, preview: '一件事', status };
    render(<ActiveDock rows={[row]} />);
    const badge = document.querySelector(`[data-dock-row="${id}"] [data-dock-row-status]`);
    expect(badge?.getAttribute('data-tone')).toBe(taskToneOf(status));
    cleanup();
  });

  /**
   * 三档取值互不相同——否则「按状态取色」这句话本身没有区分力（一个恒返回同一档的
   * 实现会让上面那组用例全绿）。
   */
  it('这三种状态确实落在三个不同档位上', () => {
    expect(new Set(['blocked', 'in_progress', 'pending'].map(taskToneOf)).size).toBe(3);
  });
});
