/**
 * **目录页那两个页签**（`topos-expert-market` D5）。
 *
 * ## 这是一次回滚，所以要说清「这次为什么不一样」
 *
 * `AppPanes.tsx` 上一轮的注释写着「流程与专家两个页签都已撤（专家不再由用户手工挑）」，
 * 而 `composer-team-removed.test.tsx` 记下了理由：撤的是**让用户在发消息前手工挑一个
 * 专家配置卡**——那要求他在还没开始干活时就答"该派谁"，而那正是他要 Topos 替他判断
 * 的事，何况那一挑只插一段文本、运行时一切照旧。
 *
 * 这一轮加回来的两个页签不是同一件事：
 *
 *  - 摆的是**专家包**（有正文、有成员、有自带技能），不是配置卡，两个 id 空间不相交；
 *  - 选中是一次**真的状态变更**（`summon.select`）：装谁的正文、进谁的技能；
 *  - **模型召唤不了自己**——这是用户唯一够得着专家包的地方，撤掉等于那批资产不可达。
 *
 * 因此下面第一条是**反向**断言：不给召唤能力时，那两个页签一个都不许冒出来。上一轮
 * 那条裁决在"没有召唤"的世界里一个字没变。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SummonRef } from '@topos/core/protocol';

import { CatalogFixture } from './summon-pane-fixture.js';
import type { CatalogFixturePort as SummonPort } from './summon-pane-fixture.js';
import type { SummonCard } from '@topos/plugin-subagent/ui';
import { appUiModuleHost } from '@/ui-extensions.js';

afterEach(async () => {
  cleanup();
  await appUiModuleHost.setEnabled('@topos/plugin-subagent', true);
  await appUiModuleHost.setEnabled('@topos/plugin-team', true);
});

const DESIGNER: SummonCard = {
  kind: 'expert',
  id: 'ui-designer',
  lead: 'UI Designer',
  profession: '界面设计师',
  displayName: '像素君',
  displayDescription: '帮你把想法画成界面',
  tags: ['设计', '原型', '走查', '第四个'],
  quickPrompts: ['帮我画一个登录页'],
  category: '设计',
  members: [],
  skills: ['ui-designer/figma'],
  source: 'package',
};

const COMPANY: SummonCard = {
  kind: 'team',
  id: 'software-company',
  lead: 'tech-lead',
  profession: '软件公司',
  displayName: '软件公司',
  displayDescription: '一个团把需求做成上线',
  category: '研发',
  members: ['tech-lead', 'engineer'],
  people: {
    'tech-lead': { displayName: '晓航', profession: '技术负责人', role: 'leader' },
    engineer: { displayName: '阿远', profession: '开发工程师', role: 'member' },
  },
  skills: [],
  source: 'package',
};

function portOf(patch: Partial<SummonPort> = {}): SummonPort {
  return {
    experts: [DESIGNER],
    teams: [COMPANY],
    summoned: null,
    onOpen: () => undefined,
    onSummon: () => undefined,
    onClear: () => undefined,
    ...patch,
  };
}

function tabsOf(container: HTMLElement): (string | null)[] {
  return [...container.querySelectorAll('[data-tab]')].map((node) => node.getAttribute('data-tab'));
}

describe('页签', () => {
  it('关闭插件后它贡献的目录入口退出，宿主系统页仍然可用', async () => {
    await appUiModuleHost.setEnabled('@topos/plugin-subagent', false);
    await appUiModuleHost.setEnabled('@topos/plugin-team', false);
    const view = render(<CatalogFixture />);

    expect(tabsOf(view.container)).toEqual([
      'plugins',
      '@topos/plugin-skill:skills',
      '@topos/plugin-mcp:servers',
    ]);
  });

  it('给了召唤能力时多出专家与专家团两档，技能与插件仍在', () => {
    const view = render(<CatalogFixture summon={portOf()} />);

    expect(tabsOf(view.container)).toEqual([
      'plugins',
      '@topos/plugin-skill:skills',
      '@topos/plugin-mcp:servers',
      '@topos/plugin-subagent:catalog',
      '@topos/plugin-team:catalog',
      '@topos/plugin-team:workspace-teams',
    ]);
  });

  it('启用但没有专家的目录保持入口，打开后呈现明确空态', async () => {
    const view = render(<CatalogFixture summon={portOf({ experts: [] })} />);

    expect(tabsOf(view.container)).toContain('@topos/plugin-subagent:catalog');
    await userEvent.click(
      view.container.querySelector('[data-tab="@topos/plugin-subagent:catalog"]')!,
    );
    await waitFor(() => expect(view.container.querySelector('[data-summon-empty]')).not.toBeNull());
  });

  /**
   * **目录页自己重新取一次。**
   *
   * `summon-commands.ts` 上写着「每次打开选择器都重新取……模型可以在会话中途装上
   * 一个新的专家包」——那句话在 `/` 与 `+` 两条路上成立，在目录页这条路上此前不成立：
   * 用户让模型装完一个专家包，打开「专家」页签，那位不在，敲一下 `/` 才会出现。
   *
   * 断言落在**页签露面的那一刻**而不是点击某个页签：一位都装不到时那一档整个不摆，
   * 于是"点进去再刷新"这条路对刚装上的第一个包永远走不通。
   */
  it('每次首次打开目录页都会取新目录，不依赖预先缓存', async () => {
    const onOpen = vi.fn();
    const view = render(<CatalogFixture summon={portOf({ onOpen })} />);
    await userEvent.click(
      view.container.querySelector('[data-tab="@topos/plugin-subagent:catalog"]')!,
    );
    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
  });
});

describe('卡片', () => {
  async function openExperts(port: SummonPort = portOf()) {
    const user = userEvent.setup();
    const view = render(<CatalogFixture summon={port} />);
    await user.click(view.getByText('专家'));
    return { user, view };
  }

  it('第三方专家经过二次确认才删除，内置专家没有删除入口', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onRemoveSummon = vi.fn(async () => true);
    const removable = { ...DESIGNER, removable: true as const, providerId: 'designer-plugin' };
    const builtin = { ...DESIGNER, id: 'builtin-designer' };
    const view = render(
      <CatalogFixture
        summon={portOf({ experts: [removable, builtin] })}
        onRemoveSummon={onRemoveSummon}
      />,
    );
    await user.click(view.getByText('专家'));

    expect(document.querySelector('[data-summon-remove="builtin-designer"]')).toBeNull();
    await user.click(document.querySelector('[data-summon-remove="ui-designer"]') as HTMLElement);
    expect(onRemoveSummon).not.toHaveBeenCalled();
    await user.click(
      document.querySelector('[data-summon-remove-confirm="ui-designer"]') as HTMLElement,
    );

    expect(onRemoveSummon).toHaveBeenCalledWith({ kind: 'expert', id: 'ui-designer' });
  });

  /**
   * 用户的原话：「界面上应该展示 `displayName`、`displayDescription` 中的 zh，没有
   * 这个字段再降级展示：`name`、`description`」。所以**大字是 `displayName`**，
   * 职业退成小字。
   */
  it('大字是 displayName，职业摆小字', async () => {
    const { view } = await openExperts();

    const card = await waitFor(() => {
      const node = view.container.querySelector('[data-summon-card="ui-designer"]');
      if (node === null) {
        throw new Error('专家页签里没有卡片');
      }
      return node;
    });
    expect(card.querySelector('[data-summon-title]')?.textContent).toBe('像素君');
    expect(card.querySelector('[data-summon-sub]')?.textContent).toBe('界面设计师');
  });

  /**
   * **能点就得能用键盘点。**
   *
   * 这张卡是 antd 的 `Card`——渲染出来是个 `<div>`。只挂 `onClick` 的话鼠标能用，
   * 而 Tab 停不下来、回车没反应、读屏也不会说它可点：一整页卡片对只用键盘的人
   * 等于不存在。补的是按钮的三样语义（角色、可聚焦、回车/空格触发）。
   */
  it('卡片能用键盘打开，读屏认得出它可点', async () => {
    const user = userEvent.setup();
    const { view } = await openExperts();
    const card = await waitFor(() => {
      const node = view.container.querySelector('[data-summon-card="ui-designer"]');
      if (node === null) {
        throw new Error('专家页签里没有卡片');
      }
      return node as HTMLElement;
    });

    expect(card.getAttribute('role')).toBe('button');
    expect(card.tabIndex).toBe(0);

    card.focus();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(document.querySelector('[data-summon-detail]')).not.toBeNull();
    });
  });

  it('tag 只摆三个——第四个会把网格撑得参差不齐', async () => {
    const { view } = await openExperts();

    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-summon-card] [data-summon-tag]').length).toBe(
        3,
      );
    });
  });

  it('没有 displayName 时大字退到源里的 name（＝包 id），职业仍摆小字', async () => {
    const noName: SummonCard = { ...DESIGNER, displayName: undefined };
    const { view } = await openExperts(portOf({ experts: [noName] }));

    const card = await waitFor(() => {
      const node = view.container.querySelector('[data-summon-card="ui-designer"]');
      if (node === null) {
        throw new Error('专家页签里没有卡片');
      }
      return node;
    });
    expect(card.querySelector('[data-summon-title]')?.textContent).toBe('ui-designer');
    expect(card.querySelector('[data-summon-sub]')?.textContent).toBe('界面设计师');
  });

  /**
   * **用户截图里的那个形态**：卡片上摆着 `data-analyst data-analyst`——同一个标识
   * 一大一小印了两遍。喂一个只有 `name` / `description` 的包（`data-analysis` 那种
   * 真实形状：展示面一栏都没写），卡上只许有一行身份。
   */
  it('只有 name / description 的包：卡上只有一行身份，不把同一个标识印两遍', async () => {
    const bare: SummonCard = {
      kind: 'expert',
      id: 'data-analyst',
      lead: 'data-analyst',
      description: '做数据分析。',
      members: [],
      skills: [],
      source: 'package',
    };
    const { view } = await openExperts(portOf({ experts: [bare] }));

    const card = await waitFor(() => {
      const node = view.container.querySelector('[data-summon-card="data-analyst"]');
      if (node === null) {
        throw new Error('专家页签里没有卡片');
      }
      return node;
    });
    expect(card.querySelector('[data-summon-title]')?.textContent).toBe('data-analyst');
    expect(card.querySelector('[data-summon-sub]')).toBeNull();
  });
});

/**
 * D5 原文：**写死的表在第 15 个分类出现时不会报错**，只会把它归到「全部」里。
 * 所以这里直接喂 15 个分类，数 DOM 里的档位。
 */
describe('分类页签从数据派生', () => {
  const many: readonly SummonCard[] = Array.from({ length: 15 }, (_, index) => ({
    ...DESIGNER,
    id: `e${index}`,
    category: `第${index}类`,
  }));

  async function openWith(cards: readonly SummonCard[]) {
    const user = userEvent.setup();
    const view = render(<CatalogFixture summon={portOf({ experts: cards })} />);
    await user.click(view.getByText('专家'));
    await waitFor(() => {
      if (view.container.querySelector('[data-summon-category]') === null) {
        throw new Error('分类还没渲染');
      }
    });
    return { user, view };
  }

  it('第 15 个分类自成一档，不被归进「全部」', async () => {
    const { view } = await openWith(many);

    const ids = [...view.container.querySelectorAll('[data-summon-category]')].map((node) =>
      node.getAttribute('data-summon-category'),
    );
    // 「全部」+ 15 档，一个都不少。
    expect(ids).toHaveLength(16);
    expect(ids).toContain('第14类');
  });

  it('点一档只留那一档的卡', async () => {
    const { user, view } = await openWith(many);

    await user.click(view.container.querySelector('[data-summon-category="第3类"]') as HTMLElement);

    await waitFor(() => {
      const ids = [...view.container.querySelectorAll('[data-summon-card]')].map((node) =>
        node.getAttribute('data-summon-card'),
      );
      expect(ids).toEqual(['e3']);
    });
  });

  it('一个分类都没有时不摆分类那一排——一排只有「全部」的页签是噪音', async () => {
    const user = userEvent.setup();
    const view = render(
      <CatalogFixture summon={portOf({ experts: [{ ...DESIGNER, category: undefined }] })} />,
    );
    await user.click(view.getByText('专家'));

    await waitFor(() => {
      expect(view.container.querySelector('[data-summon-card]')).not.toBeNull();
    });
    expect(view.container.querySelector('[data-summon-category]')).toBeNull();
  });
});

describe('详情弹窗', () => {
  async function openDetail(
    port: SummonPort,
    tab: string,
    id: string,
    onSummonTask: (ref: SummonRef, prompt: string) => void = () => undefined,
  ) {
    const user = userEvent.setup();
    const view = render(<CatalogFixture summon={port} onSummonTask={onSummonTask} />);
    await user.click(view.getByText(tab));
    const card = await waitFor(() => {
      const node = view.container.querySelector(`[data-summon-card="${id}"]`);
      if (node === null) {
        throw new Error('卡片还没渲染');
      }
      return node as HTMLElement;
    });
    await user.click(card);
    await waitFor(() => {
      if (document.querySelector('[data-summon-detail]') === null) {
        throw new Error('详情没打开');
      }
    });
    return { user, view };
  }

  /**
   * 用户的原话：「点击召唤，应该建立新任务，并带入 json 中指示的 `quickPrompts`
   * 中的 zh」。**开场白是这次动作的一部分**，不是另一个回调——分成两个之后，
   * "先填字还是先建任务"就成了每处各答一次的问题，而答错的那一处不报错。
   */
  it('底部那条通栏点下去＝召唤他并带上 quickPrompts 第一条，且弹窗关掉', async () => {
    const onSummonTask = vi.fn();
    const { user } = await openDetail(portOf(), '专家', 'ui-designer', onSummonTask);

    await user.click(document.querySelector('[data-summon-do]') as HTMLElement);

    expect(onSummonTask).toHaveBeenCalledWith(
      { kind: 'expert', id: 'ui-designer' },
      '帮我画一个登录页',
    );
    await waitFor(() => {
      expect(document.querySelector('[data-summon-detail]')).toBeNull();
    });
  });

  /**
   * **一个 `quickPrompts` 都没写的包实测有**（`data-analysis` 那一批）。那时任务照建，
   * 只是不带话——不建的话用户点了召唤什么都没发生，他分不清是包没写还是召唤坏了。
   */
  it('包里一句开场白都没写时照样召唤，只是带的是空串', async () => {
    const onSummonTask = vi.fn();
    const mute: SummonCard = { ...DESIGNER, quickPrompts: undefined };
    const { user } = await openDetail(
      portOf({ experts: [mute] }),
      '专家',
      'ui-designer',
      onSummonTask,
    );

    await user.click(document.querySelector('[data-summon-do]') as HTMLElement);

    expect(onSummonTask).toHaveBeenCalledWith({ kind: 'expert', id: 'ui-designer' }, '');
  });

  it('「试试这样问我」点一下：同一次动作，只是换了这一句开场白', async () => {
    const onSummonTask = vi.fn();
    const { user } = await openDetail(portOf(), '专家', 'ui-designer', onSummonTask);

    await user.click(
      (await waitFor(() => {
        const node = document.querySelector('[data-summon-prompt]');
        if (node === null) {
          throw new Error('没有「试试这样问我」');
        }
        return node;
      })) as HTMLElement,
    );

    expect(onSummonTask).toHaveBeenCalledWith(
      { kind: 'expert', id: 'ui-designer' },
      '帮我画一个登录页',
    );
  });

  it('不给召唤能力时那条通栏与「试试这样问我」都不摆——点了没反应比不摆更糟', async () => {
    const user = userEvent.setup();
    const view = render(<CatalogFixture summon={portOf()} />);
    await user.click(view.getByText('专家'));
    await user.click(
      (await waitFor(() => {
        const node = view.container.querySelector('[data-summon-card="ui-designer"]');
        if (node === null) {
          throw new Error('卡片还没渲染');
        }
        return node;
      })) as HTMLElement,
    );

    await waitFor(() => {
      if (document.querySelector('[data-summon-detail]') === null) {
        throw new Error('详情没打开');
      }
    });
    expect(document.querySelector('[data-summon-prompt]')).toBeNull();
    expect(document.querySelector('[data-summon-do]')).toBeNull();
  });

  it('专家团列得出成员，且主理人标得出来', async () => {
    await openDetail(portOf(), '专家团', 'software-company');

    const members = [...document.querySelectorAll('[data-summon-member]')].map((node) =>
      node.getAttribute('data-summon-member'),
    );
    expect(members).toEqual(['tech-lead', 'engineer']);
    expect(
      document.querySelector('[data-summon-member="tech-lead"]')?.getAttribute('data-summon-lead'),
    ).toBe('true');
    expect(
      document.querySelector('[data-summon-member="engineer"]')?.getAttribute('data-summon-lead'),
    ).toBeNull();
  });

  /**
   * **用户截图里那个 `data-analyst data-analyst` 就长在这一列上。**
   *
   * 宿主那侧 `teamDisplayOf` 已经把人名与职业**都**退到了 agent 名（`SummonMemberListing`
   * 那两栏的注释写着「缺省回退到职业 / 缺省回退到 id」），于是这一行拿到的两栏逐字
   * 相同——界面再各摆一行，同一个标识就印了两遍。
   */
  it('成员的人名与职业逐字相同时只摆一行，不把同一个标识印两遍', async () => {
    const flat: SummonCard = {
      ...COMPANY,
      members: ['data-analyst'],
      lead: 'data-analyst',
      people: {
        'data-analyst': { displayName: 'data-analyst', profession: 'data-analyst', role: 'leader' },
      },
    };
    await openDetail(portOf({ teams: [flat] }), '专家团', 'software-company');

    const row = document.querySelector('[data-summon-member="data-analyst"]');
    expect(row).not.toBeNull();
    expect(row?.textContent?.match(/data-analyst/gu)?.length).toBe(1);
  });

  it('单专家没有成员名单那一节——一位专家没有成员，摆一张空名单是编出来的', async () => {
    await openDetail(portOf(), '专家', 'ui-designer');

    expect(document.querySelector('[data-summon-roster]')).toBeNull();
  });
});
