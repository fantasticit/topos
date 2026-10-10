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

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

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
      if (method === 'summon.list') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        if (params?.workspaceId !== id) {
          throw new Error('workspaceId 必须是非空字符串。');
        }
        return {
          experts: [],
          groups: [
            { id: 'research-brief', provider: 'expert-package' },
            { id: 'bug-hunt', provider: 'expert-package' },
          ],
        };
      }
      return inner(method, params);
    },
  });
}

/**
 * 触发一次 `summon.list`。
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
      const asked = host.calls.filter((one) => one.method === 'summon.list');
      expect(asked.length, '压根没问过 summon.list').toBeGreaterThan(0);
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
      expect(menu?.querySelector('[data-asset-kind="summon-team"][data-asset-id="research-brief"]')) //
        .not.toBeNull();
      expect(menu?.querySelector('[data-asset-kind="summon-team"][data-asset-id="bug-hunt"]')) //
        .not.toBeNull();
    });
  });
});

/**
 * **后台报上来的团名与介绍要一路走到清单上。**
 *
 * 这是典型的 Wire 断点：`summon.list` 带着团队展示字段，而解析层只要漏掉这一栏，
 * 屏幕上就退回一排目录名——`personLabelOf` 会老老实实退到标识，任何一处都不会报错。
 * 因此判据落在**从原始回包到 `TeamChoice`** 这一跳上。
 */
describe('团队的展示面一路带到清单', () => {
  it('displays 里的团名与介绍落在选项上', async () => {
    const { listTeamOptions } = await import('@/features/launchpad/data/catalog-commands.js');
    const bridge = {
      call: async () => ({
        experts: [],
        groups: [
          {
            id: 'review',
            provider: '@fixture/roster',
            removable: true,
            displayName: '评审团',
            displayDescription: '把变更评审到可以合并',
          },
          { id: 'gpt-researcher-team', provider: 'expert-package', displayName: '深度研究团队' },
        ],
      }),
      attach: () => undefined,
      detach: () => undefined,
    } as never;

    const options = await listTeamOptions(bridge, { workspaceId: 'w1' });

    expect(options).toEqual([
      {
        id: 'review',
        provider: '@fixture/roster',
        builtin: false,
        displayName: '评审团',
        description: '把变更评审到可以合并',
      },
      {
        id: 'gpt-researcher-team',
        provider: 'expert-package',
        builtin: true,
        displayName: '深度研究团队',
      },
    ]);
  });

  /** 老后台不报这一栏时照常给出选项，只是没有名字可写——不是整份清单塌掉。 */
  it('后台不报 displays 时仍列得出团队', async () => {
    const { listTeamOptions } = await import('@/features/launchpad/data/catalog-commands.js');
    const bridge = {
      call: async () => ({
        experts: [],
        groups: [{ id: 'review', provider: '@fixture/roster', removable: true }],
      }),
      attach: () => undefined,
      detach: () => undefined,
    } as never;

    expect(await listTeamOptions(bridge, { workspaceId: 'w1' })).toEqual([
      { id: 'review', provider: '@fixture/roster', builtin: false },
    ]);
  });
});
