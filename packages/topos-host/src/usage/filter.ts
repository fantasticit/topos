import type { UsageQuery, UsageRow } from './types.js';
import { HostError } from '../errors.js';
import { onlyKeys } from '../local-document.js';

export function dayOf(at: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string) => parts.find((one) => one.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function validDayOf(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function rangeOf(value: unknown): UsageQuery['range'] {
  const range = value ?? 'all';
  const specific =
    typeof range === 'object' && range !== null && 'day' in range ? range.day : undefined;
  if (
    typeof range === 'object' &&
    range !== null &&
    (Array.isArray(range) || Object.keys(range).length !== 1)
  ) {
    throw new HostError('USAGE_INVALID_QUERY', '统计日期范围无效。请重新选择日期。');
  }
  const validDay = validDayOf(specific);
  if (!['all', '7d', '30d', 'today'].includes(range as string) && !validDay) {
    throw new HostError('USAGE_INVALID_QUERY', '统计日期范围无效。请重新选择日期后重试。');
  }
  return validDay ? { day: specific as string } : (range as UsageQuery['range']);
}

export function usageQueryOf(input: Record<string, unknown>): UsageQuery {
  onlyKeys(input, [
    'workspaceId',
    'sessionId',
    'sourceKey',
    'modelKey',
    'range',
    'timeZone',
    'pageSize',
    'cursor',
  ]);
  if (input.timeZone !== undefined && typeof input.timeZone !== 'string') {
    throw new HostError('USAGE_INVALID_QUERY', '统计时区无效。请重新选择时区。');
  }
  const timeZone = typeof input.timeZone === 'string' ? input.timeZone : 'UTC';
  try {
    dayOf(Date.now(), timeZone);
  } catch {
    throw new HostError('USAGE_INVALID_QUERY', '统计时区无法识别。请重新选择时区后重试。');
  }
  const range = rangeOf(input.range);
  const pageSize = input.pageSize ?? 50;
  if (!Number.isInteger(pageSize) || Number(pageSize) < 1 || Number(pageSize) > 200) {
    throw new HostError('USAGE_INVALID_QUERY', '统计分页范围无效。请重新加载用量历史后重试。');
  }
  const result: Record<string, unknown> = { range, timeZone, pageSize };
  for (const key of ['workspaceId', 'sessionId', 'sourceKey', 'modelKey', 'cursor']) {
    if (input[key] === undefined) {
      continue;
    }
    if (typeof input[key] !== 'string' || input[key] === '') {
      throw new HostError('USAGE_INVALID_QUERY', '统计筛选无效。请重新选择筛选条件后重试。');
    }
    result[key] = input[key];
  }
  if (result.sessionId !== undefined && result.workspaceId === undefined) {
    throw new HostError(
      'USAGE_INVALID_QUERY',
      '尚未指定任务所属工作区。请从任务列表重新打开用量历史。',
    );
  }
  return result as unknown as UsageQuery;
}

export function matchesUsage(row: UsageRow, query: UsageQuery, now: number): boolean {
  const identities = [
    [query.workspaceId, row.workspaceId],
    [query.sessionId, row.sessionId],
    [query.sourceKey, row.source.key],
    [query.modelKey, row.model],
  ];
  if (identities.some(([wanted, actual]) => wanted !== undefined && wanted !== actual)) {
    return false;
  }
  if (query.range === 'all') {
    return true;
  }
  if (row.settledAt === null) {
    return false;
  }
  const day = dayOf(row.settledAt, query.timeZone);
  if (typeof query.range === 'object') {
    return day === query.range.day;
  }
  const today = dayOf(now, query.timeZone);
  const days = { today: 1, '7d': 7, '30d': 30 }[query.range];
  const delta = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000;
  return delta >= 0 && delta < days;
}
