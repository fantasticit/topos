/**
 * **接线检查：Agent 与 Agent 小队真的从 `App` 走到了屏幕，也真的走回了宿主。**
 *
 * 这一档是补的，不是原本就有的——补它的原因是一次实测：`use-summon` / 目录页 /
 * `/` 那三层各自都有用例、各自全绿，而 `App.tsx` 里那一行 `summon={summon}` 被摘掉
 * 之后，**204 个文件 1330 条用例一条都不红**。目录页、`+`、芯片当场全部消失，
 * 没有任何一处报错——正是本仓栽过八次的那个形态（`orphanJobsOf` 是第一次）。
 *
 * 因此这里断的不是"组件收到 props 会怎样"（那几层已经断过了），而是**最后一段线**：
 *  1. 起手就问了 `summon.list`——没有这一问，屏幕上永远是空目录；
 *  2. 卡片真出现在插件页里——证明那份回答被摆上去了，不只是取回来；
 *  3. 点「召唤」真发 `summon.select`，且带对了 kind 与 id——证明它是一次状态变更，
 *     而不是"界面上有个漂亮的芯片，而运行时一切照旧"（`AppComposer.tsx` 的原话）。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
});

type FakeHost = ReturnType<typeof createFakeHost>;

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

const DESIGNER = {
  kind: 'expert',
  id: 'ui-designer',
  lead: 'UI Designer',
  profession: '界面设计师',
  displayName: '像素君',
  displayDescription: '帮你把想法画成界面',
  tags: ['设计'],
  quickPrompts: [],
  members: [],
  skills: ['ui-designer/figma'],
  source: 'package',
};

/** 总是给一个工作区：一个都没有时启动路径压根不去装载工作区内容。 */
function stub(host: FakeHost, rows: Readonly<Record<string, unknown>>): FakeHost {
  const answers: Record<string, unknown> = {
    'workspace.list': [{ id: 'main', name: 'main' }],
    /*
     * **「智能体」那一屏由 `team` 这块能力点亮。** 目录搬过去之后
     * （`topos-agent-ia` 第 4 步），不给这一行的话整屏 `return null`，
     * 而这条用例会把"能力没开"误读成"接线断了"。
     */
    'capability.list': [
      {
        id: 'team',
        enabled: true,
        selfEnabled: true,
        requires: [],
        packageName: '@topos/plugin-team',
      },
    ],
    ...rows,
  };
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    const reply = await original(method, params);
    return method in answers ? answers[method] : reply;
  };
  return host;
}

/**
 * 走到「智能体 → Agent」那一屏。
 *
 * **目录搬家了**：它从前是「插件」页上的一个页签，现在由宿主渲染、经
 * `SurfaceContext.agentCatalogSlot` 交给这一屏（`topos-agent-ia` 第 4 步）。
 * 这条用例断的仍是同一段线——宿主报上来的那位有没有真的被摆到屏幕上。
 *
 * 缺省视图就是「Agent」，因此这里只等卡片，不点任何东西。
 */
async function openAgentCatalog(): Promise<void> {
  await waitUntil(() => document.querySelector('[data-summon-card="ui-designer"]') !== null);
}

function hostWithDesigner(): FakeHost {
  return stub(createFakeHost(), {
    'summon.list': { experts: [DESIGNER], teams: [] },
    'summon.current': { summoned: null },
    'summon.select': { summoned: { kind: 'expert', id: 'ui-designer' } },
  });
}

describe('Agent 与 Agent 小队接到了宿主上', () => {
  it('起手就问 summon.list——不问的话目录页永远是空的', async () => {
    const host = hostWithDesigner();
    render(<App bridge={host} initial={{ ...initialState(), route: 'agent-collaboration' }} />);

    await waitUntil(() => host.calls.some((one) => one.method === 'summon.list'));

    expect(host.calls.filter((one) => one.method === 'summon.list').length).toBeGreaterThan(0);
  });

  it('宿主报上来的那位真出现在「智能体」页里——取回来了不等于摆上去了', async () => {
    const host = hostWithDesigner();
    render(<App bridge={host} initial={{ ...initialState(), route: 'agent-collaboration' }} />);

    await openAgentCatalog();

    expect(document.querySelector('[data-summon-card="ui-designer"]')).not.toBeNull();
  });

  /**
   * **带着一个当前会话跑。** 召唤是挂在会话上的（`session-team.ts` 那份文档），
   * 没有会话时 `use-summon` 会把选择挂起、等会话建起来再落——那是刻意的，
   * 但这条用例要验的是"点下去真发出去"，所以这里先给它一个会话。
   */
  it('点召唤真发 summon.select，且带对了 kind 与 id', async () => {
    const user = userEvent.setup();
    const host = stub(hostWithDesigner(), {
      'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
    });
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'agent-collaboration', currentSessionId: 's1' }}
      />,
    );
    await openAgentCatalog();

    await user.click(document.querySelector('[data-summon-card="ui-designer"]')!);
    await waitUntil(() => document.querySelector('[data-summon-do="ui-designer"]') !== null);
    await user.click(document.querySelector('[data-summon-do="ui-designer"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'summon.select'));

    const call = host.calls.find((one) => one.method === 'summon.select');
    expect(call?.params?.kind).toBe('expert');
    expect(call?.params?.id).toBe('ui-designer');
  });
});
