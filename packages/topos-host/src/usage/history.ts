import type { TokenTotals } from '@topos/core/observability';
import type { UsageRow } from './types.js';
import { dayOf } from './filter.js';
export interface ModelUsage {
  model: string | null;
  sourceKey: string | null;
  tokens: { -readonly [K in keyof TokenTotals]: TokenTotals[K] };
}
export interface DayUsage {
  day: string;
  unknownRuns: number;
  models: ModelUsage[];
}
const blank = (): TokenTotals => ({
  runs: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});
function previous(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
function streakOf(days: readonly string[], today: string) {
  let longest = 0;
  let length = 0;
  let last = '';
  for (const day of days) {
    length = previous(day) === last ? length + 1 : 1;
    longest = Math.max(length, longest);
    last = day;
  }
  const active = new Set(days);
  let cursor = active.has(today) ? today : previous(today);
  let current = 0;
  while (active.has(cursor)) {
    current++;
    cursor = previous(cursor);
  }
  return { current, longest };
}
/** 只投影调用者已过滤且去重的唯一用量事实；未知量不填成零。 */
export function usageHistory(rows: readonly UsageRow[], timeZone: string, now: number) {
  const days = new Map<string, DayUsage>();
  for (const row of rows) {
    if (row.settledAt === null) {
      continue;
    }
    const day = dayOf(row.settledAt, timeZone);
    const value = days.get(day) ?? { day, unknownRuns: 0, models: [] };
    days.set(day, value);
    if (row.tokens === null) {
      value.unknownRuns++;
      continue;
    }
    let model = value.models.find(
      (one) => one.model === row.model && one.sourceKey === row.source.key,
    );
    if (model === undefined) {
      model = { model: row.model, sourceKey: row.source.key, tokens: blank() };
      value.models.push(model);
    }
    for (const key of Object.keys(model.tokens) as (keyof TokenTotals)[]) {
      model.tokens[key] += row.tokens[key];
    }
  }
  const values = [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  return {
    coverage: {
      basis: 'retained-events' as const,
      unknownRuns: rows.filter((row) => row.tokens === null).length,
      unknownDates: rows.filter((row) => row.settledAt === null).length,
    },
    days: values,
    streak: streakOf(
      values.map((day) => day.day),
      dayOf(now, timeZone),
    ),
  };
}
