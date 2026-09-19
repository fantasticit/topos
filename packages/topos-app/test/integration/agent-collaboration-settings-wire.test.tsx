// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

it('协作设置进入插件管理页', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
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
      ];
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

  const settings = await screen.findByRole('button', { name: '协作设置' });
  expect(settings.getAttribute('disabled')).toBeNull();
  await user.click(settings);

  await waitFor(() =>
    expect(document.querySelector('[data-nav="catalog"]')?.getAttribute('data-active')).toBe(
      'true',
    ),
  );
});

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

  await user.click(await screen.findByRole('button', { name: 'Agent 小队' }));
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
 * **Wire 未完成不算完成：宿主那块「外部 Agent」配置面真的摆进了「智能体」页。**
 *
 * 它住在宿主这一侧（`external-agent.*` 端口在那儿），而那一屏是 `@topos/plugin-team`
 * 的——中间靠 `SurfaceContext.externalAgentsSlot` 这个位置接上（`topos-agent-ia` D5）。
 * 摘掉那一行的现象是「那一档只剩『接入远程 Agent』」，而那与「宿主没给这个能力」
 * 在屏幕上完全同形——插件那一侧的用例照样全绿。这条断的就是那一段线。
 */
it('宿主那块外部 Agent 配置面真的摆进了「智能体 → 外部 Agent」', async () => {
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

  await user.click(await screen.findByRole('button', { name: '外部 Agent' }));

  // 宿主那块配置面在场（它自己那条说明按钮），且同一档里仍有接入远程那条路。
  await screen.findByRole('button', { name: '外部 Agent 使用说明' });
  expect(methods).toContain('external-agent.list');
  expect(
    screen
      .getByRole('button', { name: '外部 Agent 使用说明' })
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
      ];
    }
    if (method === 'agent.local.discover') {
      return {
        candidates: [
          {
            provider: 'claude-code',
            command: '/opt/bin/claude',
            displayName: 'Claude Code',
            version: '2.1.266',
          },
        ],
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

  await user.click(await screen.findByRole('button', { name: '管理 Agent' }));
  await user.click(await screen.findByRole('button', { name: /添加 Agent/ }));
  await user.click(await screen.findByRole('combobox', { name: '运行时' }));
  await waitFor(() =>
    expect(document.querySelectorAll('.ant-select-item-option-content').length).toBeGreaterThan(0),
  );
  const option = [
    ...document.querySelectorAll<HTMLElement>('.ant-select-item-option-content'),
  ].find((one) => /本机 Claude Code/.test(one.textContent ?? ''));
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
