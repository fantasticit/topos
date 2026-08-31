import type {
  CountMap,
  OwnedStatisticProjection,
  PluginStatisticIssue,
  PluginStatistics,
  SessionRecords,
} from './types.js';

/** 投影只能产出当前所有者下的指标；先校验完整输出，再原子接纳。 */
function validatedMetrics(value: Readonly<Record<string, CountMap>>): Record<string, CountMap> {
  const metrics: Record<string, CountMap> = Object.create(null);
  for (const [metric, counts] of Object.entries(value)) {
    if (metric.length === 0 || typeof counts !== 'object' || counts === null) {
      throw new Error('INVALID_STATISTIC');
    }
    const entries = Object.entries(counts);
    if (entries.some(([, count]) => !Number.isFinite(count) || count < 0)) {
      throw new Error('INVALID_STATISTIC_COUNT');
    }
    metrics[metric] = Object.fromEntries(entries);
  }
  return metrics;
}

export function foldPluginStatistics(
  records: SessionRecords,
  projections: readonly OwnedStatisticProjection[],
): {
  readonly plugins: PluginStatistics;
  readonly pluginIssues: readonly PluginStatisticIssue[];
} {
  const plugins: Record<string, Record<string, CountMap>> = Object.create(null);
  const pluginIssues: PluginStatisticIssue[] = [];
  for (const { pluginId: owner, contribution } of projections) {
    if (contribution.statistics === undefined) {
      continue;
    }
    let code: PluginStatisticIssue['code'] = 'PROJECTION_FAILED';
    try {
      const metrics = validatedMetrics(contribution.statistics(records));
      const current = plugins[owner] ?? (Object.create(null) as Record<string, CountMap>);
      if (Object.keys(metrics).some((metric) => Object.hasOwn(current, metric))) {
        code = 'DUPLICATE_METRIC';
        throw new Error('DUPLICATE_STATISTIC_METRIC');
      }
      plugins[owner] = { ...current, ...metrics };
    } catch (error: unknown) {
      pluginIssues.push({
        owner,
        id: contribution.id,
        code,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { plugins, pluginIssues };
}

export function mergePluginStatistics(
  left: PluginStatistics,
  right: PluginStatistics,
): PluginStatistics {
  const merged: Record<string, Record<string, CountMap>> = Object.fromEntries(
    Object.entries(left).map(([owner, metrics]) => [owner, { ...metrics }]),
  );
  for (const [owner, metrics] of Object.entries(right)) {
    const target = Object.hasOwn(merged, owner)
      ? merged[owner]!
      : (Object.create(null) as Record<string, CountMap>);
    for (const [metric, counts] of Object.entries(metrics)) {
      const previous = Object.hasOwn(target, metric) ? target[metric] : undefined;
      const current: Record<string, number> = Object.assign(Object.create(null), previous);
      for (const [key, count] of Object.entries(counts)) {
        current[key] = (current[key] ?? 0) + count;
      }
      Object.defineProperty(target, metric, {
        value: current,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    Object.defineProperty(merged, owner, {
      value: target,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return merged;
}
