/**
 * **三类共用同一套卡片语法。**
 *
 * 面板此前是一个扁平模板：图标、标题、徽章、状态词挤在同一行，三类套同一份。这一轮
 * 改成一条条目一张卡，三类填的是**同一组格子、位置恒定**——「扫一眼就知道去哪儿找
 * 状态」是这次的验收判据之一，而那句话只有在三类的槽位顺序一致时才成立。
 *
 * 判据一律落在 `data-*` 与**结构顺序**上，不断言文案、不断言样式（CLAUDE.md；
 * `topos/no-presentation-assertion` 机检着这条）。措辞改动靠人读，不靠断言。
 *
 * 面板的老行为（空则不渲染、切会话不残留、点击导航、窄窗口折叠）在
 * `active-dock-panel.test.tsx` 里；进度与上限在 `active-dock-activity-panel.test.tsx` 里。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { taskToneOf } from '@/shared/lib/agent-identity.js';

import { activityRows, fixtureAnchorOf } from '../../../fixtures/plugin-activity.js';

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

const threeKinds: readonly GuiRow[] = [
  ...activityRows([{ key: 'a', status: 'blocked', detail: '需先完成一项前置' }]),
  {
    id: 'subagent-s1',
    kind: 'subagent',
    seq: 20,
    frozen: false,
    name: 'researcher',
    status: 'running',
  },
  {
    id: 'member::侦查手::m1',
    kind: 'member',
    seq: 30,
    frozen: false,
    name: '侦查手',
    expert: 'researcher',
    status: 'running',
  },
];

const subagentRow = threeKinds[1] as GuiRow;
const memberRow = threeKinds[2] as GuiRow;

describe('活动面板：通用行与过渡期两类共用一套卡片语法', () => {
  it('三类各占一张卡，卡上标着自己是哪一类', () => {
    render(<ActiveDock rows={threeKinds} />);
    expect(cardsOf().map((card) => card.getAttribute('data-dock-kind'))).toEqual([
      'activity',
      'subagent',
      'member',
    ]);
  });

  /**
   * **主断言。** 三类的槽位顺序必须逐字相同——身份章、主标题、类别、状态。任何一类把状态
   * 挪到别处、或漏掉类别那一格，这里当场红。
   */
  it('三类的槽位顺序完全一致，状态恒在同一处', () => {
    render(<ActiveDock rows={threeKinds} />);
    const orders = cardsOf().map(slotOrderOf);
    expect(orders).toHaveLength(3);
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
    render(<ActiveDock rows={[{ ...memberRow, assignee: 'job' }]} />);
    expect(slotOrderOf(cardsOf()[0] as Element)).toEqual([
      'data-dock-row-avatar',
      'data-dock-row-title',
      'data-dock-row-kind',
      'data-dock-row-badge',
      'data-dock-row-status',
    ]);
  });

  /**
   * 说明行与定位失败两格挂在卡的下半部分，**在那个可点按钮之后**——卡片化不许把它们挪进
   * 按钮里。
   */
  it('说明行与定位失败两格是可点按钮的后继兄弟，仍在同一张卡里', () => {
    render(<ActiveDock rows={threeKinds} />);
    const selector = `[data-dock-row="${fixtureAnchorOf('a')}"]`;
    fireEvent.click(document.querySelector(selector) as HTMLElement);

    const card = document.querySelector(selector)?.closest('[data-dock-kind]') as Element;
    expect(card.querySelector(selector)).not.toBeNull();
    expect(card.querySelector('[data-dock-row] ~ [data-dock-row-depends]')).not.toBeNull();
    expect(card.querySelector('[data-dock-row] ~ [data-dock-row-missing]')).not.toBeNull();
  });
});

describe('活动面板：过渡期两类的类别与执行者不说两遍同一句话', () => {
  /**
   * 成员行的执行者恒为「团队成员」，与它的类别词逐字相同。同一张卡上把同一件事说两遍，
   * 读者会去找那个并不存在的差别。**对拍两处渲染出的文本，不断言那个词本身。**
   */
  it('执行者与类别说同一句话时，只留类别那一格', () => {
    render(<ActiveDock rows={[{ ...memberRow, assignee: 'topos.team.member' }]} />);
    const card = cardsOf()[0] as Element;
    expect(card.getAttribute('data-dock-kind')).toBe('member');
    expect(card.querySelector('[data-dock-row-kind]')).not.toBeNull();
    expect(card.querySelector('[data-dock-row-badge]')).toBeNull();
  });

  it('执行者说的是另一件事时，两格都在，且内容不同', () => {
    render(<ActiveDock rows={[{ ...memberRow, assignee: 'job' }]} />);
    const card = cardsOf()[0] as Element;
    const kind = card.querySelector('[data-dock-row-kind]')?.textContent;
    const badge = card.querySelector('[data-dock-row-badge]')?.textContent;
    expect(kind).not.toBe('');
    expect(badge).not.toBe('');
    expect(badge).not.toBe(kind);
  });

  it('子代理那一档同样只留一格', () => {
    render(<ActiveDock rows={[{ ...subagentRow, assignee: 'topos.subagent' }]} />);
    const card = cardsOf()[0] as Element;
    expect(card.getAttribute('data-dock-kind')).toBe('subagent');
    expect(card.querySelector('[data-dock-row-badge]')).toBeNull();
  });

  it('通用行没有执行者那一格——描述符里本来就没有这个字段', () => {
    render(<ActiveDock rows={activityRows([{ key: 'a', status: 'running' }])} />);
    expect(cardsOf()[0]?.querySelector('[data-dock-row-badge]')).toBeNull();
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
    render(<ActiveDock rows={threeKinds} />);
    const heading = document.querySelector('[data-active-dock] [data-dock-heading]');
    expect(heading).not.toBeNull();
    expect((heading?.textContent ?? '').trim().length).toBeGreaterThan(0);
  });

  /** 没有可数的进度时进度那一格不摆，但抬头照样在——那一格答的不是进度。 */
  it('没有进度可报时抬头仍然在', () => {
    render(<ActiveDock rows={[subagentRow, memberRow]} />);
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
    render(<ActiveDock rows={threeKinds} />);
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
    render(<ActiveDock rows={threeKinds} />);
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
    render(<ActiveDock rows={threeKinds} />);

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

describe('活动面板：过渡期两类的状态徽章色调按状态走', () => {
  /**
   * 过渡期行的状态是工作项树的枚举，色调与转录卡同一个函数（`taskToneOf`）；通用行的色调
   * 按闭集查表，由 `active-dock-panel.test.tsx` 钉住。
   */
  it.each(['blocked', 'in_progress', 'pending'])(
    'status=%s 的卡片，状态徽章取 taskToneOf 的那一档',
    (status) => {
      render(<ActiveDock rows={[{ ...memberRow, status }]} />);
      const badge = document.querySelector(
        `[data-dock-row="${memberRow.id}"] [data-dock-row-status]`,
      );
      expect(badge?.getAttribute('data-tone')).toBe(taskToneOf(status));
    },
  );

  it('这三种状态确实落在三个不同档位上', () => {
    expect(new Set(['blocked', 'in_progress', 'pending'].map(taskToneOf)).size).toBe(3);
  });
});
