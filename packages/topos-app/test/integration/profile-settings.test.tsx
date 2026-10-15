/**
 * 设置里的**个人资料页**（`topos-observability` §9）。
 *
 * 判据一律落在"这个数字出现了没有""这一栏在没有数据时是不是整个不存在"这一层，
 * 不断言文案：数字是从 RPC 一路算过来的，而文案随时会改。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { SessionStats } from '@topos/core/observability';
import { emptyStats } from '@topos/core/observability';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { HEATMAP_WEEKS } from '@/features/diagnostics/model/profile-stats.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown> | undefined;
}

const READY = {
  'workspace.list': [{ id: 'ws1', name: 'ws1' }],
  'model.list': {
    profiles: [{ id: 'm1', displayName: 'm1', baseUrl: 'x', model: 'y' }],
    currentId: 'm1',
  },
  'desktop.settings': { displayName: '老赵', workspaceId: 'ws1' },
};

function overviewOf(patch: Partial<SessionStats>): Record<string, unknown> {
  return { workspaces: 2, conversations: 7, stats: { ...emptyStats(), ...patch } };
}

function renderApp(answers: Record<string, unknown>, calls: Call[] = []) {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  const bridge = {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      calls.push({ method, params });
      return method in answers ? answers[method] : inner(method, params);
    },
  } as unknown as HostBridge;
  render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
}

/** 判据是 `data-settings-pane`，不是文案。 */
async function openProfile(): Promise<void> {
  const button = await waitFor(() => {
    const found = document.querySelector('[data-settings-pane="profile"]');
    if (found === null) {
      throw new Error('设置里没有「资料」这一格');
    }
    return found as HTMLElement;
  });
  await userEvent.click(button);
}

function statOf(name: string): string | null {
  return (
    document.querySelector(`[data-profile-stat="${name}"]`)?.getAttribute('data-value') ?? null
  );
}

describe('设置里的个人资料页', () => {
  it('数字从 RPC 来，并且显示得出来', async () => {
    renderApp({
      ...READY,
      'stats.overview': overviewOf({
        sessions: 19,
        turns: 42,
        messages: { user: 40, assistant: 55 },
        longestStreakDays: 6,
      }),
    });

    await openProfile();

    await waitFor(() => {
      expect([statOf('conversations'), statOf('sessions'), statOf('turns')]).toEqual([
        '7',
        '19',
        '42',
      ]);
    });
    expect(statOf('longest-streak')).toBe('6');
  });

  /**
   * **日界由客户端给**（core 的 `FoldStatsOptions`）：宿主不读本机时区，因为折叠是
   * 纯函数，读一次机器状态就等于同一份日志在两台机器上给出不同的连续天数。
   * 而"用户在哪个时区"只有浏览器答得上来——不传的话全世界都按 UTC 切日。
   */
  it('问统计时把浏览器的时区偏移带上', async () => {
    const calls: Call[] = [];
    renderApp({ ...READY, 'stats.overview': overviewOf({}) }, calls);

    await openProfile();

    await waitFor(() => {
      const asked = calls.filter((one) => one.method === 'stats.overview').at(-1);
      expect(asked?.params).toEqual({ timeZoneOffsetMinutes: -new Date().getTimezoneOffset() });
    });
  });

  /**
   * **D8**：`run.settled` 落地之前的运行 token 永久缺失。一条记账都没有时，
   * token 那一栏**整个不显示**——显示 0 是在断言"没烧过"，而事实是"不知道"，
   * 两者的下一步完全不同，而屏幕上那个 0 看起来毫无破绽。
   */
  it('一条记账都没有时，token 那一栏整个不出现', async () => {
    renderApp({ ...READY, 'stats.overview': overviewOf({ turns: 3 }) });

    await openProfile();

    // 先等页面真的渲染出来，否则"没有那一栏"与"还没加载完"同形。
    await waitFor(() => {
      expect(statOf('turns')).toBe('3');
    });
    expect(document.querySelector('[data-token-panel]')).toBeNull();
  });

  /** 有记账时那一栏出现，且**必须标出起算日**（design D8）。 */
  it('有记账时那一栏出现，并带着起算日', async () => {
    renderApp({
      ...READY,
      'stats.overview': overviewOf({
        tokens: {
          runs: 5,
          inputTokens: 1_000,
          outputTokens: 200,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          since: Date.UTC(2026, 7, 10, 12),
        },
      }),
    });

    await openProfile();

    const panel = await waitFor(() => {
      const found = document.querySelector('[data-token-panel]');
      if (found === null) {
        throw new Error('有记账却没有 token 那一栏');
      }
      return found;
    });
    expect([panel.getAttribute('data-token-since'), statOf('tokens-total')]).toEqual([
      '2026-08-10',
      '1200',
    ]);
  });

  /**
   * **有日志没读出来时要在页面上说出口**（design D8 的同一条精神）。
   *
   * 读不出来的会话在遍历时被静默跳过，于是每一个数字都偏小；而这一页正好有一句
   * 「对话次数不含派生会话」的说明，会把这种偏差解释成理所当然。缺失不能伪装成数值。
   */
  it('有日志没读出来时，页面上摆得出这个下界标记', async () => {
    renderApp({
      ...READY,
      'stats.overview': { ...overviewOf({ turns: 3 }), unreadable: 2 },
    });

    await openProfile();

    const note = await waitFor(() => {
      const found = document.querySelector('[data-unreadable]');
      if (found === null) {
        throw new Error('有日志读不出来却没有任何标记');
      }
      return found;
    });
    expect(note.getAttribute('data-value')).toBe('2');
  });

  /** 一份都没漏读时不摆这句话：常态下的一句"0 份读不出来"只是噪音。 */
  it('全都读出来了就不摆那句话', async () => {
    renderApp({ ...READY, 'stats.overview': { ...overviewOf({ turns: 3 }), unreadable: 0 } });

    await openProfile();

    await waitFor(() => {
      expect(statOf('turns')).toBe('3');
    });
    expect(document.querySelector('[data-unreadable]')).toBeNull();
  });

  /** 按轮次那张图撤了，页上只剩 Token 活动这一张。 */
  it('Token 活动图铺满固定天数', async () => {
    renderApp({
      ...READY,
      'stats.overview': overviewOf({ tokenCalendar: { '2026-08-01': 3000 } }),
    });

    await openProfile();

    await waitFor(() => {
      expect(document.querySelectorAll('[data-token-heatmap] [data-heat-level]')).toHaveLength(
        HEATMAP_WEEKS * 7,
      );
    });
  });

  it('工具排行按次数降序摆出来', async () => {
    renderApp({
      ...READY,
      'stats.overview': overviewOf({
        tools: { Read: 2, Bash: 9 },
      }),
    });

    await openProfile();

    await waitFor(() => {
      const names = [
        ...document.querySelectorAll('[data-rank-group="tools"] [data-rank-item]'),
      ].map((node) => node.getAttribute('data-name'));
      expect(names).toEqual(['Bash', 'Read']);
    });
  });

  /**
   * 插件登记的计量卡（G5）：宿主按目录配好标题、次数与标签，界面每一张画一张排行卡，组号取
   * 「插件:计量键」；标签按次数降序。界面不认识任何一个插件的键。
   */
  it('插件登记的计量卡按宿主给的顺序各画一张，标签按次数降序', async () => {
    renderApp({
      ...READY,
      'stats.overview': {
        ...overviewOf({}),
        metrics: [
          {
            pluginId: '@fixture/alpha',
            key: 'dispatch',
            title: '合成计量 A',
            count: 3,
            labels: { lo: 1, hi: 2 },
          },
          { pluginId: '@fixture/beta', key: 'calls', title: '合成计量 B', count: 0, labels: {} },
        ],
      },
    });

    await openProfile();

    await waitFor(() => {
      const groups = [...document.querySelectorAll('[data-rank-group]')]
        .map((node) => node.getAttribute('data-rank-group'))
        .filter((group) => group?.startsWith('@fixture/'));
      expect(groups).toEqual(['@fixture/alpha:dispatch', '@fixture/beta:calls']);
    });
    const names = [
      ...document.querySelectorAll('[data-rank-group="@fixture/alpha:dispatch"] [data-rank-item]'),
    ].map((node) => node.getAttribute('data-name'));
    expect(names).toEqual(['hi', 'lo']);
  });

  /**
   * 拉取失败要**说出来**，不能停在一个空白面板上：那与"这台机器上什么都没发生过"
   * 在屏幕上一模一样，而两者的下一步完全不同。
   */
  it('统计拉不回来时说得出话，而不是一片空白', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    const bridge = {
      ...host,
      async call(method: string, params?: Record<string, unknown>) {
        if (method === 'stats.overview') {
          throw new Error('宿主不认这个方法');
        }
        return method in READY ? READY[method as keyof typeof READY] : inner(method, params);
      },
    } as unknown as HostBridge;
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);

    await openProfile();

    await waitFor(() => {
      expect(document.querySelector('[data-profile-error]')).not.toBeNull();
    });
  });
});
