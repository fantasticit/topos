/**
 * **接线：技能页上那句「另有 N 个技能由已安装的专家提供」真的接到了 `skill.dormant`。**
 *
 * ## 这一条守的是「一片正常的空白」
 *
 * 「自带技能带命名空间、跟着主人走」那条裁决（`topos-expert-market` 第 5 步）的代价
 * design.md 逐字写过：
 *
 * > 用户会问「我装了这个专家，为什么技能页上没有他的技能」。**详情弹窗那一栏不够**
 * > ——用户的动作是去技能页找，不是去专家详情里找。**技能页上要有一句
 * > 「另有 N 个技能随已装专家提供，召唤后可用」并可跳转**，那是这条裁决的必要配套。
 *
 * 宿主那一侧早就答得出话（`skill.dormant`），而界面一次都没问过：装了 15 个专家包、
 * 32 份自带技能，技能页上一份都不出现，也没有任何一句话说得出它们在哪。**零报错。**
 *
 * ## 判据为什么落在 RPC 与那个数上
 *
 * 只渲染组件不算——本仓为「有实现、有用例、零调用者」栽过（`orphanJobsOf`）。因此
 * 第一条钉的是 `skill.dormant` 真的发了出去，第二条钉的是屏幕上那个数**来自宿主的
 * 应答**（不是界面自己从召唤目录里数的，那会是第二处判定）。
 *
 * 措辞不断言（`rules/user-facing-copy.md` 与 `topos/no-presentation-assertion`）：
 * 守的是结构——那一句在不在、数对不对、跳转跳到哪一档。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

const DESIGNER = {
  kind: 'expert',
  id: 'ui-designer',
  lead: 'UI Designer',
  displayName: '像素君',
  profession: '界面设计师',
  members: [],
  skills: ['ui-designer/figma'],
  source: 'package',
};

interface Catalog {
  readonly experts: readonly Record<string, unknown>[];
  readonly teams: readonly Record<string, unknown>[];
}

/** 一台装了专家包、但这一刻一个都没召唤的机器。 */
function machine(
  dormant: readonly string[],
  catalog: Catalog = { experts: [DESIGNER], teams: [] },
) {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  host.call = async (method, params) => {
    const fallback = await inner(method, params);
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'model.list') {
      return { currentId: 'm', profiles: [{ id: 'm', displayName: 'm' }] };
    }
    if (method === 'workspace.list') {
      return [{ id: 'w1', name: 'w1' }];
    }
    if (method === '@topos/plugin-subagent.list' || method === '@topos/plugin-team.list') {
      return catalog;
    }
    if (method === '@topos/plugin-subagent.current' || method === '@topos/plugin-team.current') {
      return { summoned: null };
    }
    if (method === 'plugin.catalog' && params?.group === 'summons') {
      return [
        { owner: '@topos/plugin-subagent', items: { experts: catalog.experts } },
        { owner: '@topos/plugin-team', items: { teams: catalog.teams } },
      ];
    }
    if (method === '@topos/plugin-skill.dormant') {
      return { count: dormant.length, names: dormant };
    }
    return fallback;
  };
  return host;
}

function openConnectors(host: ReturnType<typeof machine>) {
  return render(
    <App bridge={host} initial={{ ...initialState(), route: 'connectors', workspaceId: 'w1' }} />,
  );
}

describe('技能页上那句「另有 N 个」', () => {
  it('打开技能页时真的问了宿主一次，并把它报的那个数摆出来', async () => {
    const host = machine(['ui-designer/figma', 'ui-designer/handoff']);
    openConnectors(host);

    await waitFor(() => {
      expect(document.querySelector('[data-dormant-skills]')).not.toBeNull();
    });
    expect(host.calls.some((call) => call.method === '@topos/plugin-skill.dormant')).toBe(true);
    expect(
      document.querySelector('[data-dormant-skills]')?.getAttribute('data-dormant-skills'),
    ).toBe('2');
  });

  /**
   * **一个都没有时整句不出现。** 「另有 0 个技能……」把一次正常的状态演成了一处
   * 缺陷，而这台机器上确实没有任何东西要交代。
   */
  it('一个自带技能都没有时那一句不出现', async () => {
    const host = machine([]);
    openConnectors(host);

    await waitFor(() => {
      expect(host.calls.some((call) => call.method === '@topos/plugin-skill.dormant')).toBe(true);
    });
    expect(document.querySelector('[data-dormant-skills]')).toBeNull();
  });

  /**
   * **那一句要跳得过去。** 只说「另有 N 个」而不给下一步，用户读完仍然不知道去哪找
   * ——`rules/user-facing-copy.md` 那条判据（读完知不知道下一步该做什么）当场不过。
   */
  it('点那一句上的跳转，落到「专家」那一档', async () => {
    const user = userEvent.setup();
    const host = machine(['ui-designer/figma']);
    openConnectors(host);

    await waitFor(() => {
      expect(document.querySelector('[data-dormant-skills-open]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-dormant-skills-open]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-summon-card="ui-designer"]')).not.toBeNull();
    });
  });

  /**
   * **只装了专家团的机器上「专家」那一档根本不存在**，跳转要落到「专家团」那一档。
   * 写死跳前者就是一个点了没反应的按钮，而它不会报错。
   */
  it('只装得到专家团时，跳转落到「专家团」那一档', async () => {
    const user = userEvent.setup();
    const team = { ...DESIGNER, kind: 'team', id: 'software-company', members: [] };
    const host = machine(['software-company/xlsx'], { experts: [], teams: [team] });
    openConnectors(host);

    await waitFor(() => {
      expect(document.querySelector('[data-dormant-skills-open]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-dormant-skills-open]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-summon-card="software-company"]')).not.toBeNull();
    });
  });
});
