/**
 * 可观测性 RPC 的**解析那一侧**。
 *
 * 判据落在"形状不对时会不会抛"与"缺席与零分不分得开"这一层：一个看着正常的空壳
 * 与"这台机器上真的什么都没发生过"在屏幕上一模一样，而两者的下一步完全不同。
 */
import { describe, expect, it } from 'vitest';

import { emptyStats } from '@topos/core/observability';

import { asStatsOverview } from '@/features/diagnostics/data/observability-commands.js';

function payload(patch: Record<string, unknown>): Record<string, unknown> {
  return { workspaces: 1, conversations: 4, stats: emptyStats(), ...patch };
}

describe('统计总览的解析', () => {
  it('形状不对就抛，不给一份看着正常的空壳', () => {
    expect(() => asStatsOverview({ workspaces: 1 })).toThrow();
  });

  /**
   * **「有几份读不出来」不能在解析这一层丢掉**：它是整页数字的下界标记。
   *
   * 宿主可能报一个计数，也可能报一串标识（哪几份没读出来）。两种都收，但**说不出
   * 是几份时不许编一个 0**——0 是在断言"全读到了"。
   */
  it('读不出来的份数收得下计数与标识列表两种形状', () => {
    const counted = asStatsOverview(payload({ unreadable: 2 }));
    const listed = asStatsOverview(payload({ unreadable: ['s1', 's2', 's3'] }));

    expect([counted.unreadable, listed.unreadable]).toEqual([2, 3]);
  });

  it('宿主没报这个字段时是"不知道"，不是 0', () => {
    const silent = asStatsOverview(payload({}));
    const zero = asStatsOverview(payload({ unreadable: 0 }));

    expect([silent.unreadable, zero.unreadable]).toEqual([undefined, 0]);
  });
});
