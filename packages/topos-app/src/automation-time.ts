/**
 * 定时任务编辑页要用到的**时间原语**：本地日的形态校验、本地民用时刻 ↔ 绝对时刻、
 * 间隔周期与相位锚点。
 *
 * ## 为什么界面这一侧也要有一份
 *
 * 任务文档里 `once` 那一档存的是 `atEpochMs`（绝对时刻），`interval` 那一档存的是
 * `anchorEpochMs`（相位锚点），两样都是**绝对时间线上的一个点**。用户在屏幕上填的是
 * 「2026-03-01 09:30」这样的本地民用时刻，因此换算必须发生在**保存的那一刻**、
 * 用**这条任务自己的时区**——而不是把本地时刻原样送出去让某一层按某个说不清的时区再解释一遍。
 *
 * 界面不得 `import @topos/host`（`.eslintrc.cjs` 明令），所以换算规则在这里重写了一遍。
 * **两处的语义必须一字不差**（`topos-host/src/automation/schedule.ts` 的
 * `resolveLocalDateTime`）：
 *
 * - **回拨造成的重复时刻取第一次。** 取第二次只是把窗口整体推晚一小时，没有任何好处；
 *   而"两次都要"是多跑一次——模型配额、对外写入、桌面通知统统翻倍。
 * - **前拨吞掉的时刻顺移到跳变后的第一瞬。** 备选是"这天不跑"，而静默不跑是无人值守
 *   最坏的失败：一年一次、不声不响地漏掉一天，用户只会以为任务坏了。
 *
 * 漂开的后果不是报错，是"界面上写着九点半、实际在别的钟点跑"。因此
 * `test/automation-draft.test.ts` 里那两条夏令时用例是这份重写的验收，不是装饰。
 */
import dayjs, { type Dayjs } from 'dayjs';

const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** 认不出运行环境的时区表时退回这一小张。**够用不是全集**，用户仍可从中挑一个能跑的。 */
const FALLBACK_TIME_ZONES: readonly string[] = [
  'UTC',
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Los_Angeles',
];

/**
 * 运行环境认得的全部 IANA 时区名。
 *
 * 取不到时**不抛错也不给空表**：空表会让那一格变成一个点开什么都没有的下拉，
 * 而用户此刻要做的事（挑一个时区）与"这台机器的 ICU 数据不全"毫无关系。
 */
export function defaultTimeZones(): readonly string[] {
  const supported = Intl.supportedValuesOf;
  if (typeof supported !== 'function') {
    return FALLBACK_TIME_ZONES;
  }
  try {
    return supported('timeZone');
  } catch {
    return FALLBACK_TIME_ZONES;
  }
}

/** 本机时区。新建一条任务时它是缺省值——**只在这一处读一次**，往后跟着任务文档走。 */
export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

/**
 * 时区名认不认得出来。**认不出当场拒**：不拒的话它会安静退回本机时区，
 * 于是一条本该在东八区九点跑的任务在别的钟点上跑，而界面、日志、文件三处都看不出不对。
 */
export function isValidTimeZone(name: string): boolean {
  if (name.trim() === '') {
    return false;
  }
  try {
    Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const LOCAL_DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/** `new Date(Date.UTC(…))` 是**纯转换**（给定字段 → 同一个值），不是取当前时间。 */
const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

export interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** `YYYY-MM-DD`，且**那一天真的存在**（`2026-02-30` 不算）。 */
export function isRealLocalDate(text: string): boolean {
  return civilDateOf(text) !== null;
}

export function civilDateOf(text: string): CivilDate | null {
  if (!LOCAL_DATE_SHAPE.test(text)) {
    return null;
  }
  const [year, month, day] = text.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return null;
  }
  const sane =
    year >= 1970 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
  return sane ? { year, month, day } : null;
}

/** 补零成两位。**只用在拼 `YYYY-MM-DD` 上**——那是落盘形态，位数是它的一部分。 */
const pad2 = (value: number): string => String(value).padStart(2, '0');

export const localDateTextOf = (civil: CivilDate): string =>
  `${String(civil.year).padStart(4, '0')}-${pad2(civil.month)}-${pad2(civil.day)}`;

/**
 * 日期选择控件那两个方向的换算。
 *
 * ## 这三格是**民用日期**，不是时刻，因此一次都不许经过绝对时刻
 *
 * `fromDate` / `untilDate` / `onceDate` 落盘时都是 `YYYY-MM-DD` 这样一串日历上的日子，
 * 由宿主按**这条任务自己的时区**（`task.timeZone`）去解释——那一格另有一个控件，
 * 与这三格毫无关系。因此这里的规矩只有一条：**只读写民用字段（年 / 月 / 日），
 * 不碰 epoch、不碰 `toISOString()`、不碰 `utc()`。**
 *
 * 破了这条的后果不是报错：一个跑在东八区的用户选了 3 月 1 日，经 `toISOString()`
 * 存下去的是 2 月 28 日，而屏幕上、文件里、日志里三处各自都"对"。
 *
 * `dayjs(new Date(年, 月-1, 日))` 造的是**本机时区的那一天零点**，`.year()/.month()/.date()`
 * 读回来的还是同样那三个数——换台机器、换个时区，进去什么出来什么。
 */
export function pickerDateOf(text: string): Dayjs | null {
  const civil = civilDateOf(text.trim());
  return civil === null ? null : dayjs(new Date(civil.year, civil.month - 1, civil.day));
}

/** 选择器交出来的那一天 → `YYYY-MM-DD`。**没选即空串**，那正是"这一端不设限"。 */
export function pickedDateTextOf(value: Dayjs | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  return localDateTextOf({ year: value.year(), month: value.month() + 1, day: value.date() });
}

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

/**
 * `hourCycle: 'h23'` 是必须的：`hour12: false` 在部分 ICU 上把午夜格式化成 `24`，
 * 于是"本地 00:00"会被读成第二天——一个只在午夜任务上现形的错。
 */
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = FORMATTERS.get(timeZone);
  if (cached !== undefined) {
    return cached;
  }
  const made = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  FORMATTERS.set(timeZone, made);
  return made;
}

export interface LocalFields extends CivilDate {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

/** 绝对时刻在某个时区里的本地字段。`new Date(epochMs)` 同样是纯转换。 */
export function localFieldsOf(epochMs: number, timeZone: string): LocalFields {
  const parts = formatterFor(timeZone).formatToParts(new Date(epochMs));
  const pick = (type: string): number => {
    const found = parts.find((part) => part.type === type);
    return found === undefined ? 0 : Number(found.value);
  };
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour'),
    minute: pick('minute'),
    second: pick('second'),
  };
}

/** 该绝对时刻上的时区偏移（毫秒，恒为整分钟）。 */
function offsetAt(epochMs: number, timeZone: string): number {
  const fields = localFieldsOf(epochMs, timeZone);
  const asUtc = Date.UTC(
    fields.year,
    fields.month - 1,
    fields.day,
    fields.hour,
    fields.minute,
    fields.second,
  );
  return asUtc - Math.floor(epochMs / SECOND_MS) * SECOND_MS;
}

/**
 * 二分找出 `[lo, hi]` 之间偏移发生跳变的**第一瞬**。
 *
 * 不硬编码"跳变都是整点、都是一小时"——Lord Howe 跳 30 分钟，历史上的偏移更杂。
 * IANA 的跳变一律落在整分钟上，所以按分钟收敛就是精确解。
 */
function findTransition(lo: number, hi: number, timeZone: string): number {
  const before = offsetAt(lo, timeZone);
  let low = lo;
  let high = hi;
  while (high - low > MINUTE_MS) {
    const mid = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS;
    if (mid <= low || mid >= high) {
      break;
    }
    if (offsetAt(mid, timeZone) === before) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return high;
}

const civilKeyOf = (fields: LocalFields): string =>
  `${fields.year}-${fields.month}-${fields.day} ${fields.hour}:${fields.minute}`;

/**
 * 本地民用时刻 → 绝对时刻。夏令时的两种病态各有明确处置，理由写在文件头。
 *
 * 两个候选取自**跳变两侧**的偏移，各自往前推一天、往后推一天去取——不能拿
 * `offsetAt(guess)` 迭代出第二个候选：回拨那一小时里 `guess` 两侧的偏移相同，
 * 迭代法会收敛到同一个值，于是"重复的那一小时"永远判不出来。
 */
export function resolveLocalEpochMs(
  civil: CivilDate,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const guess = Date.UTC(civil.year, civil.month - 1, civil.day, hour, minute);
  const wanted = `${civil.year}-${civil.month}-${civil.day} ${hour}:${minute}`;
  const first = guess - offsetAt(guess - DAY_MS, timeZone);
  const second = guess - offsetAt(guess + DAY_MS, timeZone);
  const hits = [...new Set([first, second])]
    .filter((candidate) => civilKeyOf(localFieldsOf(candidate, timeZone)) === wanted)
    .sort((a, b) => a - b);
  const earliest = hits[0];
  if (earliest !== undefined) {
    return earliest;
  }
  const lo = Math.min(first, second);
  const hi = Math.max(first, second);
  // 两个候选偏移相同却都对不上，说明这不是一次跳变造成的空洞；退到较晚的候选，
  // 保证仍有一个确定的落点，而不是把"没有落点"泄漏给调用方。
  if (lo === hi || offsetAt(lo, timeZone) === offsetAt(hi, timeZone)) {
    return hi;
  }
  return findTransition(lo, hi, timeZone);
}

/** 间隔那一档的周期。**只有分钟与小时两档**，与任务文档的闭集一致。 */
export function intervalPeriodMs(every: number, unit: 'minutes' | 'hours'): number {
  return every * (unit === 'hours' ? HOUR_MS : MINUTE_MS);
}

/**
 * 相位锚点：**严格晚于此刻的那一格网格点**（`k × 周期`，k 为整数）。
 *
 * 用户不填这一格，由界面在保存时定。两条理由：
 *
 * 1. **锚点落在周期的整数倍上，窗口序列就永远落在同一张网格上。** 窗口是
 *    `anchor + k × 周期`，而 `anchor` 本身是周期的整数倍，因此它与"什么时候按的保存"
 *    无关。这一点是刚性要求而不是洁癖：幂等键键在**窗口起点**上
 *    （`idempotencyKeyOf(taskId, windowStart)`），锚点若跟着保存时刻走，一次改名重存
 *    就把整条时间线平移，已经跑过的窗口全部变成"没跑过"的新窗口。
 * 2. **取严格晚于此刻的那一格，而不是当前这一格。** 当前那一格在过去，且落在缺省
 *    300 秒宽限窗内时，一条刚保存的任务会立刻被判为"到点"。**保存不是运行。**
 *
 * 代价是诚实的：网格锚在 UTC 纪元上，因此"每 6 小时"在偏移不是整小时的时区
 * （如 Asia/Kolkata）会落在本地的半点上。要固定本地钟点的用户要的是"周期"那一档，
 * 那一档本来就按本地时刻解释。
 */
export function nextAnchorEpochMs(nowEpochMs: number, periodMs: number): number {
  return (Math.floor(nowEpochMs / periodMs) + 1) * periodMs;
}
