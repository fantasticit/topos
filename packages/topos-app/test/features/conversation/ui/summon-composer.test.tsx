/**
 * **召唤在输入框上的三个入口**：`/` 清单、`+` 号菜单、以及输入框下方那枚芯片。
 *
 * ## 这份用例守的是本仓栽过的那个坑
 *
 * `AppComposer.tsx` 的原话（它守着团队那一档）：
 *
 * > 顺手把它改成 mention 的效果是「用户选了团队，界面上有个漂亮的芯片，而运行时
 * > 一切照旧」，且不报错。
 *
 * 召唤与团队同类：带不带那位专家决定这一轮装不装他的正文与附带能力，两样
 * 都在 `createAgent` 那一刻定死。因此**每一条选中的断言都落在「回调真的被调了、参数
 * 对不对」上，外加一条「编辑器里一个字都不多」**——后者是那个失败形态的另一半：
 * 一段 `@expert{x}` 文本看起来像成功了。
 *
 * ## 撤掉的那套不许原样搬回来
 *
 * `ComposerTeam.tsx` 出生即孤儿（96 行、从未被任何文件 import），同一个 commit 还配了
 * 断言它不在 DOM 里的用例。这里因此有一条**反向**断言：不给召唤能力时，`+` 里的全集
 * 仍然为空——新增的两档是**由数据点亮的**，不是硬编码回来的两个按钮。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SummonRef } from '@topos/core/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import type { SummonPort } from '@/features/launchpad/application/use-summon.js';
import type { SummonCard } from '@/features/launchpad/model/summon-catalog.js';

afterEach(cleanup);

const DESIGNER: SummonCard = {
  kind: 'expert',
  provider: 'expert-package',
  id: 'ui-designer',
  lead: 'UI Designer',
  profession: '界面设计师',
  displayName: '像素君',
  displayDescription: '帮你把想法画成界面',
  members: [],
};

const COMPANY: SummonCard = {
  kind: 'group',
  provider: '@fixture/roster',
  id: 'software-company',
  lead: 'tech-lead',
  profession: '软件公司',
  members: ['tech-lead', 'engineer'],
};

/** 一份专家**配置卡**（`<ws>/experts/*.json`）——它与召唤目录不是同一个 id 空间。 */
const EXPERT_ASSETS = [
  { kind: 'expert', id: 'reviewer', workspaceId: 'w1', summary: '审阅' },
] as never;

function portOf(patch: Partial<SummonPort> = {}): SummonPort {
  return {
    experts: [DESIGNER],
    groups: [COMPANY],
    summoned: null,
    onOpen: () => undefined,
    onSummon: () => undefined,
    onClear: () => undefined,
    ...patch,
  };
}

function composer(summon?: SummonPort) {
  return render(
    <AppComposer
      assets={EXPERT_ASSETS}
      workspaceId="w1"
      sandboxMode="workspace-write"
      placement="transcript"
      files={[]}
      workspaces={[]}
      dispatch={() => undefined}
      onSend={() => undefined}
      onStop={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
      {...(summon === undefined ? {} : { summon })}
    />,
  );
}

async function slashInput(): Promise<HTMLElement> {
  return waitFor(() => {
    const node = document.querySelector('[data-composer-input]') as HTMLElement | null;
    if (node === null) {
      throw new Error('还没渲染出输入框');
    }
    return node;
  });
}

function composerText(): string {
  return (document.querySelector('[data-composer-input]') as HTMLElement | null)?.textContent ?? '';
}

/*
 * **浮层查 `baseElement`，不查 `container`。**
 *
 * 菜单与面板现在经 `DocumentOverlay` portal 到 `document.body`——那是浮层该待的地方
 * （逃出祖先的裁剪与层叠上下文），antd 自己的 Dropdown 一直如此。`view.container`
 * 只是挂载节点，portal 出去的东西不在它里面，于是这些查询一律落空。
 *
 * 改成 `baseElement`（RTL 的文档级作用域）**不是放宽**：元素仍必须存在、仍必须能从这次
 * 渲染的文档里查到；断言「不存在」的那几条作用域反而更大了，更严不更松。
 */
describe('/ 里的召唤两档', () => {
  it('列得出召唤得动的专家与专家团，且各自标着自己的 kind', async () => {
    const user = userEvent.setup();
    composer(portOf());
    (await slashInput()).focus();

    await user.keyboard('/');

    await waitFor(() => {
      expect(
        document.querySelector(
          '[data-slash-menu] [data-asset-kind="summon-expert"][data-asset-id="ui-designer"]',
        ),
      ).not.toBeNull();
    });
    expect(
      document.querySelector(
        '[data-slash-menu] [data-asset-kind="summon-team"][data-asset-id="software-company"]',
      ),
    ).not.toBeNull();
  });

  it('唤起时重新取一次目录——模型可能刚刚装上一个新的专家包', async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    composer(portOf({ onOpen }));
    (await slashInput()).focus();

    await user.keyboard('/');

    await waitFor(() => {
      expect(onOpen).toHaveBeenCalled();
    });
  });

  it('选中一位专家＝真召唤，**而且编辑器里一个字都不多**——它不是 mention', async () => {
    const onSummon = vi.fn();
    const user = userEvent.setup();
    composer(portOf({ onSummon }));
    (await slashInput()).focus();
    await user.keyboard('/');
    const row = await waitFor(() => {
      const node = document.querySelector(
        '[data-slash-menu] [data-asset-kind="summon-expert"][data-asset-id="ui-designer"]',
      ) as HTMLElement | null;
      if (node === null) {
        throw new Error('/ 里没有召唤那一分区');
      }
      return node;
    });

    await user.click(row);

    expect(onSummon).toHaveBeenCalledWith({
      provider: 'expert-package',
      id: 'ui-designer',
    } satisfies SummonRef);
    // 走 mention 的那一版会在这里留下 `@expert{ui-designer}`；不收草稿的会留下 `/`。
    expect(composerText()).toBe('');
  });

  it('选中一个专家团发的是 team 那一档的 kind，不是 expert', async () => {
    const onSummon = vi.fn();
    const user = userEvent.setup();
    composer(portOf({ onSummon }));
    (await slashInput()).focus();
    await user.keyboard('/');
    const row = await waitFor(() => {
      const node = document.querySelector(
        '[data-slash-menu] [data-asset-kind="summon-team"][data-asset-id="software-company"]',
      ) as HTMLElement | null;
      if (node === null) {
        throw new Error('/ 里没有专家团那一分区');
      }
      return node;
    });

    await user.click(row);

    expect(onSummon).toHaveBeenCalledWith({ provider: '@fixture/roster', id: 'software-company' });
  });

  /**
   * **两个 id 空间不相交**（`summon.ts` 头注释那张表）：专家配置卡有工具白名单没有
   * 正文，专家包反过来。把召唤挂到配置卡上的结果是当场 `SUMMON_NOT_FOUND`。
   * 这一条钉的正是「那一档没被顺手改掉」。
   */
  it('专家配置卡那一档仍然插 mention，不召唤——它们不是同一个 id 空间', async () => {
    const onSummon = vi.fn();
    const user = userEvent.setup();
    composer(portOf({ onSummon }));
    (await slashInput()).focus();
    await user.keyboard('/');
    const row = await waitFor(() => {
      const node = document.querySelector(
        '[data-slash-menu] [data-asset-kind="expert"][data-asset-id="reviewer"]',
      ) as HTMLElement | null;
      if (node === null) {
        throw new Error('/ 里没有专家配置卡那一分区');
      }
      return node;
    });

    await user.click(row);

    expect(onSummon).not.toHaveBeenCalled();
    expect(composerText()).not.toBe('');
  });
});

describe('+ 号里的召唤两档', () => {
  it('不给召唤能力时不显示召唤入口', async () => {
    const user = userEvent.setup();
    const view = composer();

    await user.click(view.getByLabelText('添加'));

    const items = [...view.baseElement.querySelectorAll('[data-plus-item]')].map((node) =>
      node.getAttribute('data-plus-item'),
    );
    expect(items).toEqual([]);
  });

  it('给了召唤能力时多出专家与专家团两档', async () => {
    const user = userEvent.setup();
    const view = composer(portOf());

    await user.click(view.getByLabelText('添加'));

    const items = [...view.baseElement.querySelectorAll('[data-plus-item]')].map((node) =>
      node.getAttribute('data-plus-item'),
    );
    expect(items).toEqual(['summon-expert', 'summon-team']);
  });

  it('一位专家都装不到时那一档整个不出现，不摆一个点开是空的入口', async () => {
    const user = userEvent.setup();
    const view = composer(portOf({ experts: [] }));

    await user.click(view.getByLabelText('添加'));

    const items = [...view.baseElement.querySelectorAll('[data-plus-item]')].map((node) =>
      node.getAttribute('data-plus-item'),
    );
    expect(items).toEqual(['summon-team']);
  });

  it('选中即召唤，且编辑器里一个字都不多', async () => {
    const onSummon = vi.fn();
    const user = userEvent.setup();
    const view = composer(portOf({ onSummon }));
    await slashInput();

    await user.click(view.getByLabelText('添加'));
    await user.click(
      view.baseElement.querySelector('[data-plus-item="summon-expert"]') as HTMLElement,
    );
    await user.click(
      (await waitFor(() => {
        const node = view.baseElement.querySelector(
          '[data-summon-menu] [data-summon-id="ui-designer"]',
        ) as HTMLElement | null;
        if (node === null) {
          throw new Error('+ 里没有召唤那一档的清单');
        }
        return node;
      })) as HTMLElement,
    );

    expect(onSummon).toHaveBeenCalledWith({ provider: 'expert-package', id: 'ui-designer' });
    expect(composerText()).toBe('');
  });
});

describe('工具条上那枚召唤芯片', () => {
  /**
   * **它和「+」是一件事的两半**：「+」是去召唤，芯片是"现在带着谁"。分开摆在
   * 两行，用户要在两个地方各看一眼才知道这次运行是怎么配的。
   *
   * 从前它自成一行（夹在工具条与页脚之间）。那样做的理由是"不塞进
   * `[data-composer-footer]`"——那一排两格是常驻的，而召唤只有一态才出现，
   * 混进去会让格数随会话变（`composer-team-removed.test.tsx` 把「恰好两格」
   * 钉成了规格）。那个理由**只否掉了页脚**，没说它不能进工具条。
   */
  it('挂在工具条左侧那一格里，和「+」同排', () => {
    const view = composer(
      portOf({ summoned: { provider: '@fixture/roster', id: 'software-team-lead' } }),
    );
    const left = view.baseElement.querySelector('[data-composer-tools="left"]');

    // 先钉容器本身：少了这一句，选不中时 `left?.…` 是 undefined，而
    // `expect(undefined).not.toBeNull()` 照样通过——一条永远绿的断言。
    expect(left).not.toBeNull();
    expect(left?.querySelector('[data-summon-chip]')).not.toBeNull();
  });

  /** 页脚那一排仍然只有常驻的两格——上面那条不许把它挤歪。 */
  it('没有顺手挪进页脚', () => {
    const view = composer(
      portOf({ summoned: { provider: '@fixture/roster', id: 'software-team-lead' } }),
    );
    const footer = view.baseElement.querySelector('[data-composer-footer]');

    expect(footer).not.toBeNull();
    expect(footer?.querySelector('[data-summon-chip]')).toBeNull();
  });

  it('没召唤时不摆——一枚指向空的芯片说不出它在说什么', () => {
    const view = composer(portOf());

    expect(view.baseElement.querySelector('[data-summon-chip]')).toBeNull();
  });

  it('召唤了就挂上，且认得出它指的是谁', () => {
    const view = composer(portOf({ summoned: { provider: 'expert-package', id: 'ui-designer' } }));

    expect(
      view.baseElement.querySelector('[data-summon-chip]')?.getAttribute('data-summon-id'),
    ).toBe('ui-designer');
  });

  it('目录里没有这一位时也照样挂着——那说明这台机器上的包变了，不是「没召唤」', () => {
    const view = composer(portOf({ summoned: { provider: 'expert-package', id: '早就卸掉的' } }));

    expect(view.baseElement.querySelector('[data-summon-chip]')).not.toBeNull();
  });

  /**
   * **点外面就关掉。**
   *
   * 这条不是新机制：`useDismiss` 早就在了，`ComposerPermission` / `ComposerPlus` /
   * `ComposerWorkspace` / `ComposerModel` 四个面板全都接着它。唯独这一枚芯片漏了，
   * 于是它开着之后只能再点一次芯片才收得回去——而用户的第一反应永远是点别处。
   *
   * 专家与专家团在同一张面板里列着，所以这一条同时管住两类。
   */
  it('点面板外面就关掉', async () => {
    const user = userEvent.setup();
    const view = composer(portOf({ summoned: { provider: 'expert-package', id: 'ui-designer' } }));

    await user.click(view.baseElement.querySelector('[data-summon-chip]') as HTMLElement);
    expect(view.baseElement.querySelector('[data-summon-panel]')).not.toBeNull();

    fireEvent.pointerDown(document.body);
    /*
     * **关掉之后节点不是当场消失的。** 浮层现在有退场动画（`useOverlayPresence`）：
     * 点外面的那一刻它立刻变成不可交互（`inert` + `aria-hidden`，交互意义上已经关了），
     * 视觉退场跑完才卸载。`waitFor` 是**轮询**到那个条件，不是睡一段固定时长——
     * 断言本身一个字没放宽，仍然是「面板必须从文档里消失」。
     */
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-summon-panel]')).toBeNull();
    });
  });

  /** 点面板**里面**不许关——那会让用户挑不中任何一位。 */
  it('点面板里面不关', async () => {
    const user = userEvent.setup();
    const view = composer(portOf({ summoned: { provider: 'expert-package', id: 'ui-designer' } }));

    await user.click(view.baseElement.querySelector('[data-summon-chip]') as HTMLElement);
    const panel = view.baseElement.querySelector('[data-summon-panel]');
    expect(panel).not.toBeNull();

    fireEvent.pointerDown(panel as Element);
    expect(view.baseElement.querySelector('[data-summon-panel]')).not.toBeNull();
  });

  it('点得开，点开能换一位', async () => {
    const onSummon = vi.fn();
    const user = userEvent.setup();
    const view = composer(
      portOf({ onSummon, summoned: { provider: 'expert-package', id: 'ui-designer' } }),
    );

    await user.click(view.baseElement.querySelector('[data-summon-chip]') as HTMLElement);
    await user.click(
      view.baseElement.querySelector(
        '[data-summon-menu] [data-summon-id="software-company"]',
      ) as HTMLElement,
    );

    expect(onSummon).toHaveBeenCalledWith({ provider: '@fixture/roster', id: 'software-company' });
  });

  it('点得开，点开能取消——取消走 summon.clear 那条路，不是召唤一个空的', async () => {
    const onClear = vi.fn();
    const onSummon = vi.fn();
    const user = userEvent.setup();
    const view = composer(
      portOf({ onClear, onSummon, summoned: { provider: 'expert-package', id: 'ui-designer' } }),
    );

    await user.click(view.baseElement.querySelector('[data-summon-chip]') as HTMLElement);
    await user.click(view.baseElement.querySelector('[data-summon-clear]') as HTMLElement);

    expect(onClear).toHaveBeenCalled();
    expect(onSummon).not.toHaveBeenCalled();
  });

  /**
   * 页脚那一排是「这次运行怎么装配的」，两格都是常驻的；召唤是三态里只有一态才出现的
   * 东西。混进去会让那一排的格数随会话变，而 `composer-team-removed.test.tsx` 恰恰把
   * 「恰好两格」钉成了规格——这一条与那一条互为对照。
   */
  it('芯片不塞进页脚那一排，那一排仍恰好两格', () => {
    const view = composer(portOf({ summoned: { provider: 'expert-package', id: 'ui-designer' } }));

    expect(view.baseElement.querySelector('[data-composer-footer]')?.children.length).toBe(2);
    expect(view.baseElement.querySelector('[data-summon-chip]')).not.toBeNull();
  });
});
