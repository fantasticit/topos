/**
 * **团队选择器发出去的 `workspaceId` 必须是真的那个。**
 *
 * 用户连着三次报「还是选不到团队」，而每一次的根因都在链条的不同一跳：
 * 先是 `dist` 旧、再是铺包旧，最后这一次是**应用发了个空串**。
 *
 * `state.workspaceId` 在用户显式点过工作区之前是空串；空串发给宿主，它拒
 * `workspaceId 必须是非空字符串`，而 `listTeamOptions` 的 `catch` 把错误吞掉、
 * 返回空表——屏幕上看起来就像"这个工作区里没有团队"。**整条链上没有一处报错。**
 *
 * 根因已经在 `App.tsx` 上修掉（一打开就把工作区定下来），这一条是**回归护栏**：
 * 判据落在发出去的那个标识上，而不是"清单非空"——后者在宿主换个理由失败时也红，
 * 说不清是哪一环。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { createSummonUi } from '@topos/plugin-subagent/ui';

import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

/** 一个只认得某个标识的假宿主：拿别的来问就跟真宿主一样拒。 */
function hostOnlyKnowing(id: string): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  return Object.assign(host, {
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      if (method === 'workspace.list') {
        return [{ id, name: id }];
      }
      if (method.startsWith('@topos/plugin-team.')) {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        if (params?.workspaceId !== id) {
          throw new Error('workspaceId 必须是非空字符串。');
        }
        return method === '@topos/plugin-team.list'
          ? {
              teams: ['research-brief', 'bug-hunt'].map((name) => ({
                id: name,
                kind: 'team',
                lead: 'lead',
                members: [],
                skills: [],
                source: 'package',
              })),
            }
          : { summoned: null };
      }
      return inner(method, params);
    },
  });
}

/**
 * 触发一次 `team.list`。
 *
 * **走斜杠命令那条路**：`+` 号里那一档与页脚那一格已经撤了（用户裁决，见
 * `composer-team-removed.test.tsx`），而这条护栏守的不是入口、是**发出去的
 * `workspaceId` 到底是不是真的那个**——那条约束在任何一条会问团队的路上都成立。
 */
async function askTeams(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const input = await waitFor(() => {
    const node = document.querySelector('[data-composer-input]') as HTMLElement | null;
    if (node === null) {
      throw new Error('还没渲染出输入框');
    }
    return node;
  });
  input.focus();
  await user.keyboard('/');
}

describe('还没点过工作区时也要选得到团队', () => {
  it('发出去的 workspaceId 是真的那个，不是空串', async () => {
    const host = hostOnlyKnowing('w-real');
    const user = userEvent.setup();
    // **刻意不给 workspaceId**：这正是刚打开应用时的状态。
    render(<App initial={initialState()} bridge={host} />);

    await askTeams(user);

    await waitFor(() => {
      const asked = host.calls.filter((one) => one.method === '@topos/plugin-team.list');
      expect(asked.length).toBeGreaterThan(0);
      for (const one of asked) {
        expect((one.params as { workspaceId?: unknown }).workspaceId).toBe('w-real');
      }
    });
  });

  it('包自带的那几个团队因此选得到', async () => {
    const host = hostOnlyKnowing('w-real');
    const user = userEvent.setup();
    render(<App initial={initialState()} bridge={host} />);

    await askTeams(user);

    // 判据挪到斜杠菜单：`+` 号那一档已撤，而"包自带的团队选得到"这条约束仍在。
    await waitFor(() => {
      const menu = document.querySelector('[data-slash-menu]');
      expect(
        menu?.querySelector(
          '[data-plugin-owner="@topos/plugin-team"][data-command-id="research-brief"]',
        ),
      ) //
        .not.toBeNull();
      expect(
        menu?.querySelector('[data-plugin-owner="@topos/plugin-team"][data-command-id="bug-hunt"]'),
      ) //
        .not.toBeNull();
    });
  });
});

/**
 * **后台报上来的团名与介绍要一路走到清单上。**
 *
 * 这是典型的 Wire 断点：`team.list` 早就带着 `displays` 了，而解析层只要漏掉这一栏，
 * 屏幕上就退回一排目录名——`personLabelOf` 会老老实实退到标识，任何一处都不会报错。
 * 因此判据落在**从原始回包到 `TeamChoice`** 这一跳上。
 */
describe('团队的展示面一路带到清单', () => {
  it('displays 里的团名与介绍落在选项上', async () => {
    const commands = await teamCommands([
      {
        id: 'review',
        displayName: '评审团',
        description: '把变更评审到可以合并',
        source: 'team-md',
      },
      { id: 'gpt-researcher-team', displayName: '深度研究团队', source: 'package' },
    ]);
    expect(commands.map(({ id, label, description }) => ({ id, label, description }))).toEqual([
      { id: 'review', label: '评审团', description: '把变更评审到可以合并' },
      { id: 'gpt-researcher-team', label: '深度研究团队', description: undefined },
    ]);
  });
  it('后台不报展示字段时仍列得出团队', async () => {
    const commands = await teamCommands([{ id: 'review', source: 'team-md' }]);
    expect(commands.map(({ id, label }) => ({ id, label }))).toEqual([
      { id: 'review', label: 'review' },
    ]);
  });
});

async function teamCommands(teams: readonly Record<string, unknown>[]) {
  const owner = '@topos/plugin-team';
  const registry = createUiExtensionRegistry();
  const module = createSummonUi(owner, 'team');
  await registry.activate(owner, module.register);
  const source = registry.list('composer.plus')[0]!;
  try {
    return await source.commands!(
      { query: '', workspaceId: 'w1' },
      {
        owner,
        services: {
          control: {
            call: async () => ({
              teams: teams.map((team) => ({
                kind: 'team',
                lead: 'lead',
                members: [],
                skills: [],
                ...team,
              })),
            }),
          },
        },
      },
    );
  } finally {
    registry.disposeOwner(owner);
  }
}
