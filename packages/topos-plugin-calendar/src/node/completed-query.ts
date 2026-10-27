import { calendarDate } from './validation.js';

function dateBound(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    return calendarDate(value);
  } catch {
    throw new Error('完成日期无效，请使用 YYYY-MM-DD 日期字符串。');
  }
}

/** 按当地日历日期比较真实完成时刻，避免模型换算毫秒及夏令时偏差。 */
export function completedQuery(input: Record<string, unknown>) {
  const timeZone = input.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (typeof timeZone !== 'string') {
    throw new Error('查询时区无效，请使用有效的 IANA 时区名称。');
  }
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    throw new Error('查询时区无效，请使用有效的 IANA 时区名称。');
  }
  const month = input.completedMonth;
  if (month !== undefined) {
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new Error('完成月份无效，请使用 YYYY-MM。');
    }
    calendarDate(`${month}-01`);
  }
  const from = dateBound(input.completedFrom);
  const to = dateBound(input.completedTo);
  if (from !== undefined && to !== undefined && from >= to) {
    throw new Error('完成日期范围无效，结束日期必须晚于开始日期。');
  }
  if (month !== undefined && (from !== undefined || to !== undefined)) {
    throw new Error('请使用完成月份或完成日期范围中的一种查询方式。');
  }
  return {
    timeZone,
    matches(completedAt: number | null): boolean {
      if (month === undefined && from === undefined && to === undefined) {
        return true;
      }
      if (typeof completedAt !== 'number' || !Number.isFinite(completedAt)) {
        return false;
      }
      const parts = formatter.formatToParts(completedAt);
      const part = (type: string) => parts.find((one) => one.type === type)?.value ?? '';
      const date = `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
      return (
        (month === undefined || date.slice(0, 7) === month) &&
        (from === undefined || date >= from) &&
        (to === undefined || date < to)
      );
    },
  };
}
