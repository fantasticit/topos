/**
 * **接线检查：专家与专家团真的从 `App` 走到了屏幕，也真的走回了宿主。**
 *
 * 这一档是补的，不是原本就有的——补它的原因是一次实测：`use-summon` / 目录页 /
 * `/` 那三层各自都有用例、各自全绿，而 `App.tsx` 里那一行 `summon={summon}` 被摘掉
 * 之后，**204 个文件 1330 条用例一条都不红**。目录页、`+`、芯片当场全部消失，
 * 没有任何一处报错——正是本仓栽过八次的那个形态（`orphanJobsOf` 是第一次）。
 *
 * 因此这里断的不是"组件收到 props 会怎样"（那几层已经断过了），而是**最后一段线**：
 *  1. 起手就问了 `@topos/plugin-subagent.list`——没有这一问，屏幕上永远是空目录；
 *  2. 卡片真出现在插件页里——证明那份回答被摆上去了，不只是取回来；
 *  3. 点「召唤」真发 `@topos/plugin-subagent.select`，且带对了 kind 与 id——证明它是一次状态变更，
 *     而不是"界面上有个漂亮的芯片，而运行时一切照旧"（`AppComposer.tsx` 的原话）。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

import { createFakeHost } from './fake-host.js';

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
 * 切到「专家」那一页签。**按 `data-node-key` 定位，不按标签文案**——文案改一个字
 * 就该由文案自己的用例去管，不该让接线用例跟着红。
 */
async function openExpertsTab(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await waitUntil(
    () => document.querySelector('[data-node-key="@topos/plugin-subagent:catalog"]') !== null,
  );
  await user.click(document.querySelector('[data-node-key="@topos/plugin-subagent:catalog"]')!);
}

function hostWithDesigner(): FakeHost {
  return stub(createFakeHost(), {
    '@topos/plugin-subagent.list': { experts: [DESIGNER], teams: [] },
    '@topos/plugin-subagent.current': { summoned: null },
    '@topos/plugin-subagent.select': { summoned: { kind: 'expert', id: 'ui-designer' } },
  });
}

describe('专家与专家团接到了宿主上', () => {
  it('打开目录即读取所属插件，不依赖宿主预取领域列表', async () => {
    const host = hostWithDesigner();
    render(<App bridge={host} initial={{ ...initialState(), route: 'connectors' }} />);
    await openExpertsTab(userEvent.setup());
    await waitUntil(() => host.calls.some((one) => one.method === '@topos/plugin-subagent.list'));

    expect(
      host.calls.filter((one) => one.method === '@topos/plugin-subagent.list').length,
    ).toBeGreaterThan(0);
  });

  it('宿主报上来的那位真出现在插件页里——取回来了不等于摆上去了', async () => {
    const user = userEvent.setup();
    const host = hostWithDesigner();
    render(<App bridge={host} initial={{ ...initialState(), route: 'connectors' }} />);

    await openExpertsTab(user);
    await waitUntil(() => document.querySelector('[data-summon-card="ui-designer"]') !== null);

    expect(document.querySelector('[data-summon-card="ui-designer"]')).not.toBeNull();
  });

  /**
   * **带着一个当前会话跑。** 召唤是挂在会话上的（`session-team.ts` 那份文档），
   * 没有会话时 `use-summon` 会把选择挂起、等会话建起来再落——那是刻意的，
   * 但这条用例要验的是"点下去真发出去"，所以这里先给它一个会话。
   */
  it('点召唤真发 @topos/plugin-subagent.select，且带对了 kind 与 id', async () => {
    const user = userEvent.setup();
    const host = stub(hostWithDesigner(), {
      'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
    });
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'connectors', currentSessionId: 's1' }}
      />,
    );
    await openExpertsTab(user);
    await waitUntil(() => document.querySelector('[data-summon-card="ui-designer"]') !== null);

    await user.click(document.querySelector('[data-summon-card="ui-designer"]')!);
    await waitUntil(() => document.querySelector('[data-summon-do="ui-designer"]') !== null);
    await user.click(document.querySelector('[data-summon-do="ui-designer"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === '@topos/plugin-subagent.select'));

    const call = host.calls.find((one) => one.method === '@topos/plugin-subagent.select');
    expect(call?.params?.kind).toBe('expert');
    expect(call?.params?.id).toBe('ui-designer');
  });
});
