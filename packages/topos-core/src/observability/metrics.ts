/**
 * 扩展事件计量（G5）：资料页上「某件事做过几次、按什么分组」的通用账本。
 *
 * 插件在自己的扩展事件上封存一格 `metric: { key, label? }`（写入期已校验形状），平台只做两件事：
 * 按 **(插件键, 计量键)** 计次数，按标签分组计数。键的含义、标签是什么，平台一概不认——标题由
 * owner 在 manifest `declares.metrics` 里登记，界面按目录配上去。
 *
 * 只认插件命名空间里的事件（`plugin.<pluginKey>.<local>`）：计量必须说得出归谁，归属取自类型里
 * 的插件键，载荷里自报的身份不算。
 */
import { PLUGIN_EVENT_PREFIX, isPluginEventType } from '../protocol/plugin-event.js';
import type { SessionEvent } from '../session/types.js';

import type { CountMap, MetricStats } from './types.js';

/** 计量在 `SessionStats.metrics` 里的键：`<插件键>.<计量键>`。插件键不含点号。 */
export function metricStatsKeyOf(pluginKey: string, key: string): string {
  return `${pluginKey}.${key}`;
}

/** 折叠期的可变账：键 → 次数与标签分组。 */
export type MetricAccumulator = Map<
  string,
  { count: number; readonly labels: Map<string, number> }
>;

/** 一条事件若带计量，记进账里。不在插件命名空间里的事件即使带了这一格也不记。 */
export function absorbMetric(acc: MetricAccumulator, event: SessionEvent): void {
  if (event.type !== 'extension' || event.metric === undefined) {
    return;
  }
  if (!isPluginEventType(event.extType)) {
    return;
  }
  const pluginKey = event.extType.slice(PLUGIN_EVENT_PREFIX.length).split('.')[0] ?? '';
  const statsKey = metricStatsKeyOf(pluginKey, event.metric.key);
  const slot = acc.get(statsKey) ?? { count: 0, labels: new Map<string, number>() };
  slot.count += 1;
  const label = event.metric.label;
  if (label !== undefined) {
    slot.labels.set(label, (slot.labels.get(label) ?? 0) + 1);
  }
  acc.set(statsKey, slot);
}

export function freezeMetrics(acc: MetricAccumulator): Readonly<Record<string, MetricStats>> {
  return Object.fromEntries(
    [...acc].map(([key, slot]) => [
      key,
      { count: slot.count, labels: Object.fromEntries(slot.labels) as CountMap },
    ]),
  );
}

function mergeCountMaps(left: CountMap, right: CountMap): CountMap {
  const merged: Record<string, number> = { ...left };
  for (const [key, count] of Object.entries(right)) {
    merged[key] = (merged[key] ?? 0) + count;
  }
  return merged;
}

/** 逐键相加：与顺序无关，跨会话合并可结合。 */
export function mergeMetrics(
  left: Readonly<Record<string, MetricStats>>,
  right: Readonly<Record<string, MetricStats>>,
): Readonly<Record<string, MetricStats>> {
  const merged: Record<string, MetricStats> = { ...left };
  for (const [key, stat] of Object.entries(right)) {
    const existing = merged[key];
    merged[key] =
      existing === undefined
        ? stat
        : {
            count: existing.count + stat.count,
            labels: mergeCountMaps(existing.labels, stat.labels),
          };
  }
  return merged;
}
