// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

/**
 * **智能体页那一行页签**（`topos-agent-page-tabs`）。
 *
 * 按 `data-tab` 找，不按可访问名找：标签上还挂着数量（「Agent 小队 1」），
 * 按名字匹配会把这几条接线用例绑死在"这一刻目录里有几支小队"上。
 * 这一屏是懒加载的，因此连"到没到场"一起等。
 */
async function findPaneTab(tab: 'catalog' | 'teams' | 'external'): Promise<HTMLElement> {
  return waitFor(() => {
    const node = document.querySelector(`[data-tab="${tab}"]`);
    if (!(node instanceof HTMLElement)) {
      throw new Error(`「智能体」页还没画出这一档：${tab}`);
    }
    return node;
  });
}

/**
 * **Wire 未完成不算完成：点一张小队卡，真的去建了一条会话并把这一队召上去。**
 *
 * 「项目群聊」撤掉之后，「把一队人用起来」这件事落在小队卡的主动作上
 * （`topos-agent-ia` D4）。中间断掉的现象是"点了没反应"，而那与"这个能力没做"
 * 在屏幕上不可分辨——正是本仓栽过的那个形态。
 *
 * 断的是三段线的顺序：**先建会话、再落召唤**，且落的是新建的那一条。
 */
it('点一张小队卡就建一条新会话，并把这一队召上去', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'capability.list') {
      return [
        {
          id: 'team',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/plugin-team',
        },
      ];
    }
    if (method === 'summon.list') {
      return {
        experts: [],
        teams: [
          {
            kind: 'team',
            id: 'delivery',
            lead: 'coordinator',
            displayName: '交付小队',
            members: ['developer'],
            people: { developer: { displayName: '开发工程师', role: 'member' } },
            skills: [],
            source: 'team-md',
            removable: true,
          },
        ],
      };
    }
    if (method === 'summon.current') {
      return { summoned: null };
    }
    if (method === 'agent.list') {
      return { profiles: [] };
    }
    return call(method, params);
  };
  const user = userEvent.setup();
  render(
    <App
      bridge={bridge}
      initial={{ ...initialState(), workspaceId: 'main', route: 'agent-collaboration' }}
    />,
  );

  await user.click(await findPaneTab('teams'));
  /*
   * **那一档现在是卡片网格 + 点开的详情弹窗**（`topos-agent-squad-ux` UX-01 / UX-02），
   * 与「Agent」那一档同一套：点卡看能力介绍与「试试这样问我」，召唤落在弹窗底部
   * 那条通栏上。这一条钉的仍是同一段线——宿主那份目录真的摆进了那一屏，且点下去
   * 真的开会话、真的召唤。
   */
  await user.click(
    await waitFor(() => {
      const card = document.querySelector('[data-summon-card="delivery"]');
      if (card === null) {
        throw new Error('那一档里没有这支小队的卡');
      }
      return card as HTMLElement;
    }),
  );
  await user.click(document.querySelector('[data-summon-do="delivery"]') as HTMLElement);

  await waitFor(() =>
    expect(bridge.calls.some((entry) => entry.method === 'summon.select')).toBe(true),
  );
  const methods = bridge.calls.map((entry) => entry.method);
  const createdAt = methods.indexOf('session.create');
  const summonedAt = methods.indexOf('summon.select');
  expect(createdAt).toBeGreaterThanOrEqual(0);
  expect(summonedAt).toBeGreaterThan(createdAt);
  expect(bridge.calls[summonedAt]?.params).toMatchObject({ kind: 'team', id: 'delivery' });
});

/**
 * **Wire 未完成不算完成：宿主那块「Agent 运行时」配置面真的摆进了「智能体」页。**
 *
 * 它住在宿主这一侧（`external-agent.*` 端口在那儿），而那一屏是 `@topos/plugin-team`
 * 的——中间靠 `SurfaceContext.externalAgentsSlot` 这个位置接上（`topos-agent-ia` D5）。
 * 摘掉那一行的现象是「那一档只剩『接入远程 Agent』」，而那与「宿主没给这个能力」
 * 在屏幕上完全同形——插件那一侧的用例照样全绿。这条断的就是那一段线。
 */
it('宿主那块 Agent 运行时配置面真的摆进了「智能体 → Agent 运行时」', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  /*
   * **自己记一遍方法名。** `bridge.calls` 是在 `createFakeHost` 的 `call` 里记的，
   * 而下面这些分支在它之前就返回了——被截住的那几条不会进那份清单。
   */
  const methods: string[] = [];
  bridge.call = async (method, params) => {
    methods.push(method);
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'capability.list') {
      return [
        {
          id: 'team',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/plugin-team',
        },
        {
          id: 'external-agent',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/app',
        },
      ];
    }
    if (method === 'external-agent.list') {
      return { profiles: [], checks: [] };
    }
    if (method === 'agent.list') {
      return { profiles: [] };
    }
    return call(method, params);
  };
  const user = userEvent.setup();
  render(
    <App
      bridge={bridge}
      initial={{ ...initialState(), workspaceId: 'main', route: 'agent-collaboration' }}
    />,
  );

  await user.click(await findPaneTab('external'));

  // 宿主那块配置面在场（它自己那条说明按钮），且同一档里仍有接入远程那条路。
  await screen.findByRole('button', { name: 'Agent 运行时使用说明' });
  expect(methods).toContain('external-agent.list');
  expect(
    screen
      .getByRole('button', { name: 'Agent 运行时使用说明' })
      .closest('[data-collaboration-view]')
      ?.getAttribute('data-collaboration-view'),
  ).toBe('external');
  /*
   * 同一档里仍有接入远程那条路：两块并成一档，不是把其中一块顶掉。它现在收在标题头
   * 右边那枚按钮打开的弹窗里（`topos-agent-squad-ux` UX-04），铺开会把这一档的主线
   * ——照看已经装好的命令行 Agent——挤到下半屏。
   */
  expect(screen.getByRole('button', { name: '接入远程' })).not.toBeNull();
});

it('仅团队启用时不请求 Agent 运行时配置', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'capability.list') {
      return [
        {
          id: 'team',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/plugin-team',
        },
        {
          id: 'external-agent',
          enabled: false,
          selfEnabled: false,
          requires: [],
          packageName: '@topos/plugin-external-agent',
        },
      ];
    }
    if (method === 'agent.list') {
      return { profiles: [] };
    }
    return call(method, params);
  };
  render(
    <App
      bridge={bridge}
      initial={{ ...initialState(), workspaceId: 'main', route: 'agent-collaboration' }}
    />,
  );
  await findPaneTab('catalog');
  expect(document.querySelector('[data-tab="external"]')).toBeNull();
  expect(bridge.calls.some((entry) => entry.method === 'external-agent.list')).toBe(false);
});

it('仅 Agent 运行时启用时智能体页仍可打开', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'capability.list') {
      return [
        {
          id: 'external-agent',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/plugin-external-agent',
        },
      ];
    }
    if (method === 'external-agent.list') {
      return { profiles: [], checks: [] };
    }
    return call(method, params);
  };
  render(
    <App
      bridge={bridge}
      initial={{ ...initialState(), workspaceId: 'main', route: 'agent-collaboration' }}
    />,
  );
  await findPaneTab('external');
  expect(document.querySelector('[data-tab="catalog"]')).toBeNull();
  expect(document.querySelector('[data-tab="teams"]')).toBeNull();
  expect(screen.queryByRole('button', { name: '接入远程' })).toBeNull();
  expect(bridge.calls.some((entry) => entry.method === 'agent.list')).toBe(false);
});

/*
 * **Wire 未完成不算完成**：表单自己那条用例证明得了"给了选择器就摆按钮"，
 * 证明不了应用真的把宿主的目录选择能力交了上去。中间断掉的现象是"按钮永远不出现"，
 * 而那与"这个能力没做"在屏幕上不可分辨。
 */
it('宿主能选目录时，Agent 表单上的目录选择按钮真的出现', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'summon.current') {
      return { summoned: null };
    }
    if (method === 'agent.list') {
      return { profiles: [] };
    }
    if (method === 'model.list') {
      return {
        channels: [
          {
            id: 'c1',
            displayName: '本地渠道',
            baseUrl: 'http://127.0.0.1:11434/v1',
            protocol: 'openai-compatible',
            auth: 'none',
            apiKeySet: false,
          },
        ],
        profiles: [
          {
            id: 'm1',
            channelId: 'c1',
            channelDisplayName: '本地渠道',
            displayName: '模型',
            remoteModelId: 'model',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: ['默认对话模型'],
          },
        ],
        currentId: 'm1',
      };
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'capability.list') {
      return [
        {
          id: 'team',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/plugin-team',
        },
        /*
         * **运行时那一档的能力块要在场**：创建 Agent 时那张运行时表读的就是它那份配置
         * （`topos-agent-runtime` D3）。少了它，`external.port` 是 `undefined`，
         * 那张表只剩内置一条——而那正是"这台机器上一个运行时都没配"的样子。
         */
        {
          id: 'external-agent',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/app',
        },
      ];
    }
    if (method === 'external-agent.list') {
      return {
        profiles: [
          {
            id: 'claude',
            name: 'Claude Code',
            provider: 'claude',
            command: '/opt/bin/claude',
            enabled: true,
          },
        ],
        checks: [],
      };
    }
    return call(method, params);
  };
  // 壳注入的那一口（`pick-folder.ts` 的第一顺位），与桌面端 Tauri 那条走同一条判断。
  (window as unknown as { __TOPOS_PICK_FOLDER?: () => Promise<string> }).__TOPOS_PICK_FOLDER =
    async () => '/srv/code/project';
  const user = userEvent.setup();
  render(
    <App
      bridge={bridge}
      initial={{ ...initialState(), workspaceId: 'main', route: 'agent-collaboration' }}
    />,
  );

  await user.click(await screen.findByRole('button', { name: /添加 Agent/ }));
  await user.click(await screen.findByRole('combobox', { name: '运行时' }));
  await waitFor(() =>
    expect(document.querySelectorAll('.ant-select-item-option-content').length).toBeGreaterThan(0),
  );
  const option = [
    ...document.querySelectorAll<HTMLElement>('.ant-select-item-option-content'),
  ].find((one) => /Claude Code/.test(one.textContent ?? ''));
  await user.click(option as HTMLElement);
  await user.click(await screen.findByRole('button', { name: '选择工作目录' }));

  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '工作目录' })).toHaveProperty(
      'value',
      '/srv/code/project',
    ),
  );
  delete (window as unknown as { __TOPOS_PICK_FOLDER?: unknown }).__TOPOS_PICK_FOLDER;
});

/**
 * **Wire 未完成不算完成：用户在「Agent 运行时」那一档配的程序路径与模型，创建 Agent
 * 时真的生效。**
 *
 * 这是 `topos-agent-runtime` 整件事的实质。从前那张运行时表来自「智能体」页自己扫的
 * 一遍本机（`agent.local.discover`），那一页配了什么它一概不知道——两边各扫一次、
 * 各存一份，而屏幕上没有一处说得出哪份作数。
 *
 * **两头都要真**：中间那一段（`external-agent.list` → `agentRuntimeOptionsOf` →
 * `SurfaceContext.agentRuntimes` → 那张表）任何一环断掉，现象都是"表里只剩内置一条"，
 * 而那与"这台机器上一个运行时都没配"在屏幕上完全同形。因此判据落在**落进档案的那个
 * `command` 与 `model`**，不落在"表里有几项"。
 */
it('运行时那一档配的程序路径与模型，创建 Agent 时落进档案', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  const saved: Record<string, unknown>[] = [];
  bridge.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'capability.list') {
      return [
        {
          id: 'team',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/plugin-team',
        },
        /*
         * **运行时那一档的能力块要在场**：创建 Agent 时那张运行时表读的就是它那份配置
         * （`topos-agent-runtime` D3）。少了它，`external.port` 是 `undefined`，
         * 那张表只剩内置一条——而那正是"这台机器上一个运行时都没配"的样子。
         */
        {
          id: 'external-agent',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/app',
        },
      ];
    }
    if (method === 'external-agent.list') {
      return {
        profiles: [
          {
            id: 'codex',
            name: 'Codex',
            provider: 'codex',
            // 用户在那一页把路径改到了另一个版本，并给它配了模型。
            command: '/opt/homebrew/bin/codex',
            enabled: true,
            model: 'gpt-6-astra',
          },
        ],
        checks: [],
      };
    }
    if (method === 'agent.list') {
      return { profiles: [] };
    }
    if (method === 'agent.save') {
      saved.push(params as Record<string, unknown>);
      return { id: 'reviewer' };
    }
    return call(method, params);
  };
  const user = userEvent.setup();
  render(
    <App
      bridge={bridge}
      initial={{ ...initialState(), workspaceId: 'main', route: 'agent-collaboration' }}
    />,
  );

  await user.click(await screen.findByRole('button', { name: /添加 Agent/ }));
  await user.click(await screen.findByRole('combobox', { name: '运行时' }));
  await waitFor(() =>
    expect(document.querySelectorAll('.ant-select-item-option-content').length).toBeGreaterThan(0),
  );
  const codex = [...document.querySelectorAll<HTMLElement>('.ant-select-item-option-content')].find(
    (one) => /Codex/.test(one.textContent ?? ''),
  );
  expect(codex).toBeInstanceOf(HTMLElement);
  await user.click(codex as HTMLElement);
  await user.type(screen.getByRole('textbox', { name: '显示名称' }), '评审');
  await user.type(screen.getByRole('textbox', { name: '主要职责' }), '复核改动');
  await user.type(screen.getByRole('textbox', { name: '行为指令' }), '只报阻断问题');
  await user.click(screen.getByRole('button', { name: '保存 Agent' }));

  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.profile).toMatchObject({
    model: 'gpt-6-astra',
    runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/homebrew/bin/codex' },
  });
});
