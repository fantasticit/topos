/**
 * **Token 活动那张图：格子按"那天烧了多少"定档，鼠标停上去说得出是哪天、多少。**
 *
 * 与旁边那张「活动」是两条不同的曲线：那张问"哪天开过工"（轮次），这张问
 * "哪天烧得多"。一天十轮小问答与一天一次长任务，轮次一样、token 差两个数量级——
 * 只看轮次那张，用量的形状是看不出来的。
 *
 * ## 判据落在派生层
 *
 * 格子怎么排、怎么上色由 `heatmapOf` 管（它已经有自己的用例）。这里钉的是
 * **喂给它的是 token 那本日历**，以及提示文案里那两样东西：哪一天、多少 token。
 */
import { describe, expect, it } from 'vitest';

import { profileViewOf } from '@/features/diagnostics/model/profile-stats.js';
import { tokenCellTitleOf } from '@/features/diagnostics/model/token-heatmap.js';
import { emptyStats } from '@topos/core/observability';

const NOW = Date.UTC(2026, 7, 22, 12, 0, 0);

function overviewWith(tokenCalendar: Record<string, number>) {
  return {
    workspaces: 1,
    conversations: 1,
    stats: { ...emptyStats(), tokenCalendar },
    // 前端侧这一格是**读不出来的份数**（`observability-commands.ts`），不是清单。
    unreadable: 0,
  };
}

describe('Token 活动图', () => {
  it('画的是 token 那本日历，不是轮次那本', () => {
    const today = '2026-08-22';
    const view = profileViewOf(overviewWith({ [today]: 560_000_000 }), NOW, 0);
    const last = view.tokenHeatmap.at(-1);

    expect(last?.day).toBe(today);
    expect(last?.count).toBe(560_000_000);
  });

  it('没有用量时整张图是零，不是空数组——那样界面会以为还没加载', () => {
    const view = profileViewOf(overviewWith({}), NOW, 0);

    expect(view.tokenHeatmap.length).toBeGreaterThan(0);
    expect(view.tokenHeatmap.every((cell) => cell.count === 0)).toBe(true);
  });

  /**
   * **宿主没回这一格时不许崩。**
   *
   * `tokenCalendar` 是后加的，而前端拿到的 stats 是一句 `as SessionStats` 断言——
   * 旧宿主不回它。少这一格就去 `undefined[day]` 取值的话当场抛，而抛在这里的后果
   * 是**整个资料页白屏**，连旁边那张轮次图一起没。折出一张零格的图才是实话。
   */
  it('缺 tokenCalendar 时折出零格的图，不抛', () => {
    const overview = {
      workspaces: 1,
      conversations: 1,
      stats: { ...emptyStats(), tokenCalendar: undefined },
      unreadable: 0,
    } as unknown as Parameters<typeof profileViewOf>[0];

    const view = profileViewOf(overview, NOW, 0);

    expect(view.tokenHeatmap.length).toBeGreaterThan(0);
    expect(view.tokenHeatmap.every((cell) => cell.count === 0)).toBe(true);
  });
});

describe('停在格子上说的那句话', () => {
  /**
   * **要说清是哪天、烧了多少**。大数写成"5.6 亿"而不是九位数字：这一格是拿来
   * 扫一眼比大小的，`560000000` 要人在心里数位数。
   */
  it('说得出日期与用量', () => {
    expect(tokenCellTitleOf({ day: '2026-07-28', count: 560_000_000, level: 4 })).toBe(
      '7月28日 使用了 5.6亿 个 Token',
    );
  });

  it('小数目原样写', () => {
    expect(tokenCellTitleOf({ day: '2026-07-28', count: 1234, level: 1 })).toBe(
      '7月28日 使用了 1,234 个 Token',
    );
  });

  /** 万与亿之间的那一档不能跳过——中文读数里"万"是真实存在的一级。 */
  it('过万写成万', () => {
    expect(tokenCellTitleOf({ day: '2026-07-28', count: 25_000, level: 2 })).toBe(
      '7月28日 使用了 2.5万 个 Token',
    );
  });

  /** 那天没用过就直说，不写"使用了 0 个"——那读起来像出了什么问题。 */
  it('零那天说没有使用', () => {
    expect(tokenCellTitleOf({ day: '2026-07-28', count: 0, level: 0 })).toBe('7月28日 没有使用');
  });
});
