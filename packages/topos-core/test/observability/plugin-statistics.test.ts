import { describe, expect, it } from 'vitest';
import { emptyStats, foldStats, mergeStats } from '@/observability/stats';

describe('所有者隔离的统计投影', () => {
  it('核心不默认识别插件事件，只按所有者折叠与合并计数', () => {
    const plugins = [
      {
        pluginId: 'metric-owner',
        contribution: {
          id: 'counter',
          statistics: () => ({ calls: { alpha: 2 } }),
        },
      },
    ];
    expect(emptyStats().plugins).toEqual({});
    const stats = foldStats([], { plugins });
    expect(stats.plugins).toEqual({ 'metric-owner': { calls: { alpha: 2 } } });
    expect(mergeStats(stats, stats).plugins).toEqual({ 'metric-owner': { calls: { alpha: 4 } } });
  });

  it('重复指标与坏投影拒绝该贡献，保留基础统计和可诊断错误', () => {
    const stats = foldStats([], {
      plugins: [
        { pluginId: 'a', contribution: { id: 'first', statistics: () => ({ count: { x: 1 } }) } },
        {
          pluginId: 'a',
          contribution: { id: 'duplicate', statistics: () => ({ count: { x: 7 } }) },
        },
        {
          pluginId: 'b',
          contribution: {
            id: 'broken',
            statistics: () => {
              throw new Error('broken');
            },
          },
        },
        { pluginId: 'c', contribution: { id: 'healthy', statistics: () => ({ count: { y: 2 } }) } },
      ],
    });
    expect(stats.sessions).toBe(0);
    expect(stats.plugins).toEqual({ a: { count: { x: 1 } }, c: { count: { y: 2 } } });
    expect(stats.pluginIssues.map((one) => [one.owner, one.id, one.code])).toEqual([
      ['a', 'duplicate', 'DUPLICATE_METRIC'],
      ['b', 'broken', 'PROJECTION_FAILED'],
    ]);
  });
});
