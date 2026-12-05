/**
 * 用量上限恢复时刻 {time} 的写法（切片 C4-1，design.md）：本地时区、24 小时制、向上取整到分钟（宁晚勿早）；
 * 同一天「今天 HH:MM」、次日「明天 HH:MM」、同年「M月D日 HH:MM」、跨年「YYYY年M月D日 HH:MM」。
 * 已到或已过不说（恢复行这时不出现）。
 *
 * 拆两步：先交回结构化的时刻（用例只断言这一步），再成句。
 */
const MINUTE = 60_000;
const DAY = 86_400_000;

export interface ResetMoment {
  readonly kind: 'today' | 'tomorrow' | 'date' | 'full-date';
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

function partsOf(at: number, timeZone: string | undefined) {
  const parts = new Intl.DateTimeFormat('en-US', {
    ...(timeZone === undefined ? {} : { timeZone }),
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
  };
}

/** `timeZone` 缺省即系统本地时区；用例显式传，免得受运行环境影响。 */
export function resetMomentOf(
  resetsAt: number,
  now: number,
  timeZone?: string,
): ResetMoment | undefined {
  if (resetsAt <= now) {
    return undefined;
  }
  const at = partsOf(Math.ceil(resetsAt / MINUTE) * MINUTE, timeZone);
  const today = partsOf(now, timeZone);
  const days =
    (Date.UTC(at.year, at.month - 1, at.day) - Date.UTC(today.year, today.month - 1, today.day)) /
    DAY;
  return { kind: kindOf(days, at.year === today.year), ...at };
}

function kindOf(days: number, sameYear: boolean): ResetMoment['kind'] {
  if (days === 0) {
    return 'today';
  }
  if (days === 1) {
    return 'tomorrow';
  }
  return sameYear ? 'date' : 'full-date';
}

const pad = (value: number) => String(value).padStart(2, '0');

export function resetTimeText(moment: ResetMoment): string {
  const clock = `${pad(moment.hour)}:${pad(moment.minute)}`;
  switch (moment.kind) {
    case 'today':
      return `今天 ${clock}`;
    case 'tomorrow':
      return `明天 ${clock}`;
    case 'date':
      return `${String(moment.month)}月${String(moment.day)}日 ${clock}`;
    case 'full-date':
      return `${String(moment.year)}年${String(moment.month)}月${String(moment.day)}日 ${clock}`;
  }
}
