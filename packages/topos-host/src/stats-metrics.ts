/**
 * 资料页「用得最多的」那一栏里**插件登记的排行卡**（G5）。
 *
 * 次数由 core 从会话日志折出来（扩展事件封存的 `metric`，按 (插件键, 计量键) 计）；标题由插件在
 * manifest `declares.metrics` 里登记。宿主把两者按目录配好：**目录里每一条登记都出一张卡**，哪怕
 * 一次都没计过——零次也是一个事实，而「这张卡不见了」与「从来没用过」在屏幕上不该长得一样。
 * 宿主不认识任何一个插件的键或标签。
 */
import type { CountMap, SessionStats } from '@topos/core/observability';
import { metricStatsKeyOf } from '@topos/core/observability';
import { pluginKeyOf } from '@topos/plugin-contract';

import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

export interface MetricPanel {
  readonly pluginId: string;
  readonly key: string;
  /** owner 登记的标题；界面原样显示为「<标题>共 N 次」。 */
  readonly title: string;
  readonly count: number;
  /** 标签 → 次数（没带标签的只计进 `count`）。 */
  readonly labels: CountMap;
}

/** 按目录顺序配好每一张卡。目录读不出时一张都不给（不拿统计里的键去猜标题）。 */
export function metricPanelsOf(host: ToposHost, stats: SessionStats): readonly MetricPanel[] {
  return pluginCatalogOf(host).flatMap((entry) =>
    (entry.manifest.declares.metrics ?? []).map((metric) => {
      const counted = stats.metrics[metricStatsKeyOf(pluginKeyOf(entry.manifest.id), metric.key)];
      return {
        pluginId: entry.manifest.id,
        key: metric.key,
        title: metric.title,
        count: counted?.count ?? 0,
        labels: counted?.labels ?? {},
      };
    }),
  );
}
