import { describe, expect, it } from 'vitest';

import { emptyStats, foldStats, mergeStats } from '@/observability/stats';
import { metricStatsKeyOf } from '@/observability/metrics';
import type { SessionEvent } from '@/session/types';

import { log } from './log-fixture';

const FIXTURE_KEY = 'p_Zml4dHVyZQ';

function measured(label?: string, extType = `plugin.${FIXTURE_KEY}.note`): SessionEvent {
  return {
    type: 'extension',
    extType,
    payload: {},
    modelProjection: { version: 1, kind: 'none' },
    metric: label === undefined ? { key: 'dispatch' } : { key: 'dispatch', label },
  };
}

describe('扩展事件计量（G5）', () => {
  const key = metricStatsKeyOf(FIXTURE_KEY, 'dispatch');

  it('按 (插件键, 计量键) 计次数、按标签分组；没带标签的只计进总数', () => {
    const stats = foldStats(log(measured('甲'), measured('甲'), measured('乙'), measured()));

    expect(stats.metrics).toEqual({ [key]: { count: 4, labels: { 甲: 2, 乙: 1 } } });
  });

  it('不在插件命名空间里的事件不计——计量必须说得出归谁', () => {
    expect(foldStats(log(measured('甲', 'fixture.note'))).metrics).toEqual({});
  });

  it('跨会话合并与顺序无关，空统计是单位元', () => {
    const a = foldStats(log(measured('甲'), measured('乙')));
    const b = foldStats(log(measured('乙')));
    const c = foldStats(log(measured()));

    const left = mergeStats(mergeStats(a, b), c);
    const right = mergeStats(c, mergeStats(b, a));
    expect(left.metrics).toEqual(right.metrics);
    expect(left.metrics[key]).toEqual({ count: 4, labels: { 甲: 1, 乙: 2 } });
    expect(mergeStats(emptyStats(), a).metrics).toEqual(a.metrics);
  });
});
