import { calendarDate } from './validation.js';

const TIME_FIELDS = new Set([
  'now',
  'dueAt',
  'remindAt',
  'completedAt',
  'createdAt',
  'updatedAt',
  'acknowledgedAt',
  'notifiedAt',
  'startAt',
  'endAt',
]);

/** AI工具的边界转换；控制面和存储继续持有可计算的真实时刻。 */
export function toolTimeInput(input: Record<string, unknown>, action: string) {
  if (action !== 'save') {
    return input;
  }
  const result = { ...input };
  for (const key of ['dueAt', 'remindAt']) {
    const value = result[key];
    if (value === undefined || value === null) {
      continue;
    }
    if (
      typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
        value,
      )
    ) {
      throw new Error(
        '截止或提醒时间无效，请使用带时区的ISO日期时间，如2026-10-05T18:00:00+08:00。',
      );
    }
    calendarDate(value.slice(0, 10));
    const stamp = Date.parse(value);
    if (!Number.isFinite(stamp)) {
      throw new Error('截止或提醒时间无效，请检查日期和时区。');
    }
    result[key] = stamp;
  }
  return result;
}

export function toolTimeOutput(value: unknown, timeZone: string): unknown {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  });
  const format = (stamp: number) => {
    const parts = formatter.formatToParts(stamp);
    const part = (type: string) => parts.find((one) => one.type === type)?.value ?? '';
    const offset = part('timeZoneName').replace('GMT', '') || '+00:00';
    const fraction = part('fractionalSecond') === '000' ? '' : `.${part('fractionalSecond')}`;
    return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}${fraction}${offset}`;
  };
  const convert = (entry: unknown): unknown => {
    if (Array.isArray(entry)) {
      return entry.map(convert);
    }
    if (entry === null || typeof entry !== 'object') {
      return entry;
    }
    return Object.fromEntries(
      Object.entries(entry).map(([key, item]) => [
        key,
        TIME_FIELDS.has(key) && typeof item === 'number' ? format(item) : convert(item),
      ]),
    );
  };
  return convert(value);
}
