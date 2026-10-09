/**
 * 资料页计量卡（G5）由宿主按目录配好：标题来自 owner 的 manifest 登记，次数按 **(插件键, 计量键)**
 * 从统计里取——两个插件登记了同名计量键时各数各的，不串号；登记了却一次没计过的也出一张零次卡。
 * 用例只用合成插件，平台不点名任何插件。
 */
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import { emptyStats, metricStatsKeyOf, type SessionStats } from '@topos/core/observability';
import { pluginKeyOf } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import { metricPanelsOf } from '@/stats-metrics.js';

import { derivedSessionFixtureEntry } from './capability-fixture.js';
import { withHost } from './support.js';

function withMetric(
  id: string,
  mark: string,
  metrics: readonly { readonly key: string; readonly title: string }[],
): PluginRuntimeCatalogEntry {
  const entry = derivedSessionFixtureEntry(id, mark);
  return {
    ...entry,
    manifest: { ...entry.manifest, declares: { ...entry.manifest.declares, metrics } },
  };
}

const ALPHA = '@fixture/metric-alpha';
const BETA = '@fixture/metric-beta';

describe('资料页计量卡的配装', () => {
  it('同名计量键按插件各数各的；登记了没计过的给零次卡，目录顺序即卡片顺序', async () => {
    const stats: SessionStats = {
      ...emptyStats(),
      metrics: {
        [metricStatsKeyOf(pluginKeyOf(BETA), 'calls')]: { count: 2, labels: { x: 2 } },
      },
    };
    await withHost(
      async (host) => {
        expect(metricPanelsOf(host, stats)).toEqual([
          { pluginId: ALPHA, key: 'calls', title: '甲', count: 0, labels: {} },
          { pluginId: BETA, key: 'calls', title: '乙', count: 2, labels: { x: 2 } },
        ]);
      },
      {
        pluginCatalog: [
          withMetric(ALPHA, 'alpha', [{ key: 'calls', title: '甲' }]),
          withMetric(BETA, 'beta', [{ key: 'calls', title: '乙' }]),
        ],
      },
    );
  });

  it('目录读不出来时一张都不给，不拿统计里的键去猜标题', async () => {
    const stats: SessionStats = {
      ...emptyStats(),
      metrics: { [metricStatsKeyOf('orphan', 'calls')]: { count: 1, labels: {} } },
    };
    await withHost(
      async (host) => {
        expect(metricPanelsOf(host, stats)).toEqual([]);
      },
      { pluginCatalog: [] },
    );
  });
});
