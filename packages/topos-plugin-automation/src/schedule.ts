/**
 * 定时任务的**调度判定**：给定一份任务定义、一个"上次判到哪"的游标、以及**当下的墙钟**，
 * 算出「现在该不该跑」「下一个窗口是什么时候」「错过了哪些」。
 *
 * 本文件是**纯逻辑**：不起进程、不读盘、不碰网络、不取当前时间。墙钟与时区都是
 * `WallClockReading` 传进来的——`security/deadline.ts` 的 `TimeoutSeam` 是本仓现成的
 * 时钟注入范式，但它只表达**相对毫秒**，表达不了"本地 09:00"，更表达不了夏令时里
 * 重复/缺失的那一小时。所以这里注入的是「绝对时刻 + IANA 时区」这一对。
 *
 * 四条语义（每条的理由写在各自的实现处）：
 *  1. 每个 tick 按墙钟重新判，不算 delta（见 `evaluateSchedule`）
 *  2. 宽限窗（见 `classifyElapsed`）
 *  3. 错过的窗口跳过、不补跑、留痕（见 `collectElapsed` 与 `classifyElapsed`）
 *  4. 幂等键（见 `idempotencyKeyOf`）
 *
 * **不负责**：起 daemon、读写存储、判断"跑不跑得起来"（并发上限与预算）。
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const SECOND_MS = 1_000;

/**
 * 一次 tick 最多留痕多少个错过的窗口。
 *
 * 无界枚举会让单次 tick 的开销随停机时长线性增长（关机一年的"每 5 分钟"任务是十万个窗口），
 * 而"跳过不补跑"意味着这份清单**只用来留痕**——留痕不需要无界。超出时 `missedTruncated`
 * 为真，调用方据此说清"还有更早的窗口同样已跳过"，而不是安静地少报。
 */
export const MAX_MISSED_WINDOWS = 32;

/** 日历扫描的步数上限：防止一份错误定义把循环拖死（每月 31 日最多回退约 62 天）。 */
const CALENDAR_SCAN_LIMIT = 400;

// ---------------------------------------------------------------------------
// 墙钟与本地时刻
// ---------------------------------------------------------------------------

/** 一次墙钟读数。**由调用方提供**，本模块不自己取当前时间。 */
export interface WallClockReading {
  /** 绝对时刻（UTC epoch 毫秒）。 */
  readonly epochMs: number;
  /** 解释本地民用时刻用的 IANA 时区标识，例如 `America/Los_Angeles`。 */
  readonly timeZone: string;
}

/** 取一次墙钟读数的接缝，供组合根注入（本模块只消费读数，不持有接缝）。 */
export type WallClockSeam = () => WallClockReading;

/** 本地日历日期，`YYYY-MM-DD`。 */
export type LocalDate = string;

/** 本地时刻（时、分）。 */
export interface LocalTimeOfDay {
  readonly hour: number;
  readonly minute: number;
}

/**
 * 一个本地民用时刻在真实时间线上的落点。
 *
 * - `exact`：一一对应，绝大多数时候。
 * - `ambiguous`：**回拨**造成这一小时出现两次。取**第一次**，`discardedEpochMs` 是被舍弃的第二次。
 * - `skipped`：**前拨**造成这一小时不存在。顺移到跳变后的第一瞬。
 */
export type LocalResolutionKind = 'exact' | 'ambiguous' | 'skipped';

export interface LocalResolution {
  readonly kind: LocalResolutionKind;
  /** 选定的绝对时刻。三种形态都有值——本模块不产出"没有落点"这种结果。 */
  readonly epochMs: number;
  /** `ambiguous` 时被舍弃的那一次；其余形态为 `null`。 */
  readonly discardedEpochMs: number | null;
}

// ---------------------------------------------------------------------------
// 触发形态
// ---------------------------------------------------------------------------

/** 0 = 周日 … 6 = 周六，与 `Date` 的 `getUTCDay()` 同一编号。 */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type CalendarCadence =
  | { readonly unit: 'daily' }
  | { readonly unit: 'weekly'; readonly weekday: Weekday }
  | { readonly unit: 'monthly'; readonly dayOfMonth: number };

/** 周期：每天 / 每周某日 / 每月某日的某个**本地**时刻。 */
export interface CalendarTrigger {
  readonly kind: 'calendar';
  readonly cadence: CalendarCadence;
  readonly at: LocalTimeOfDay;
}

/**
 * 按间隔：每 N 分钟 / 小时。
 *
 * 间隔按**绝对时间**推进，相位由 `anchorEpochMs` 固定——它刻意不经过本地时钟，
 * 因此夏令时不会凭空多出或吞掉一批窗口。"每 30 分钟"说的就是每 30 分钟真实时间。
 */
export interface IntervalTrigger {
  readonly kind: 'interval';
  readonly every: number;
  readonly unit: 'minutes' | 'hours';
  readonly anchorEpochMs: number;
}

/**
 * 单次：某个具体时刻跑一次，跑完自动停用。
 *
 * 存的是**绝对时刻**而不是本地民用时刻：它只跑一次，没有"下一次是哪天"的问题，
 * 创建时用 `resolveLocalDateTime` 把用户输入的本地时刻解析成一个确定的瞬间即可，
 * 不必在每个 tick 上重新解释一遍——重新解释只会把夏令时的歧义引进一个本来没有歧义的形态。
 */
export interface OnceTrigger {
  readonly kind: 'once';
  readonly atEpochMs: number;
}

/**
 * Webhook：没有时间窗口，只由本机请求地址上一次鉴权通过的调用触发。
 *
 * 调度判定对它**永不到点、也永不耗尽**——耗尽会让调用方把任务停用，而一条等调用的任务
 * 不该因为"没有下一个时间窗口"就被关掉。
 */
export interface WebhookTrigger {
  readonly kind: 'webhook';
}

export type ScheduleTrigger = CalendarTrigger | IntervalTrigger | OnceTrigger | WebhookTrigger;

/** 可选的生效日期区间。两端都按**本地日**解释，且都是闭区间；留空即始终生效。 */
export interface EffectiveRange {
  readonly fromDate: LocalDate | null;
  readonly untilDate: LocalDate | null;
}

export interface ScheduledTask {
  readonly taskId: string;
  readonly trigger: ScheduleTrigger;
  readonly effectiveRange: EffectiveRange;
  /** 宽限窗秒数：醒来时刻落在窗口之后这么多秒内，仍算"到点"。 */
  readonly graceSeconds: number;
}

/** "上次判到哪"。从未判过时为 `null`。 */
export interface ScheduleCursor {
  readonly lastEvaluatedEpochMs: number | null;
}

export interface ScheduleWindow {
  readonly startEpochMs: number;
  readonly idempotencyKey: string;
}

export interface ScheduleDecision {
  /** 现在该跑的那个窗口；不该跑时为 `null`。**最多一个**——不补跑。 */
  readonly due: ScheduleWindow | null;
  /** 本次 tick 判为错过的窗口，按时间升序。只用于留痕。 */
  readonly missed: readonly ScheduleWindow[];
  /** `missed` 是否被 `MAX_MISSED_WINDOWS` 截断（更早的窗口同样已跳过）。 */
  readonly missedTruncated: boolean;
  /** 下一个还没到的窗口；此后不会再有时为 `null`。 */
  readonly next: ScheduleWindow | null;
  /** 此后不会再有任何窗口——调用方据此停用该任务（单次任务跑完、或过了生效区间末端）。 */
  readonly exhausted: boolean;
  /** 新游标，调用方持久化后于下一拍传回。 */
  readonly cursor: ScheduleCursor;
}

// ---------------------------------------------------------------------------
// 幂等键
// ---------------------------------------------------------------------------

/** 键的第一段。**只写一次**：反解认的就是它，两处各写一份迟早会对不上。 */
const KEY_PREFIX = 'sched.v1:';

/**
 * 语义四：给定"这个任务、这个窗口"算出一个**稳定的键**，让调用方拿它去问
 * `EventStore`「这个窗口跑过没有」。
 *
 * 两条硬约束：
 *  1. **只是 (taskId, 窗口起点) 的函数**。掺进任务定义的任何字段（宽限窗、生效区间、
 *     触发形态）都会让用户在界面上改一个字段就把已经跑过的窗口重新变成"没跑过"。
 *  2. **不能靠"写回停用"兜底**。单次任务的停用是 `DocStore` 上的 read-modify-write，
 *     而那里没有 CAS（`store/types.ts` 明写 `write` 是 last-write-wins）——跑起来了
 *     但写回之前进程没了就会重跑，退位窗口里两个 daemon 也会各跑一次。幂等必须由
 *     这个键 + 只追加的运行记录来保证。
 *
 * 编码用 `encodeURIComponent` 把 `taskId` 里的分隔符转义掉，保证 (id, 窗口) → 键是单射：
 * 否则 `a:1` + 窗口 `42` 会和 `a` + 窗口 `1042` 撞在一起。
 */
export function idempotencyKeyOf(taskId: string, windowStartEpochMs: number): string {
  return `${KEY_PREFIX}${encodeURIComponent(taskId)}:${windowStartEpochMs}`;
}

/**
 * 从一个幂等键反解回**窗口起点**，认不出来即 `undefined`。
 *
 * ## 谁要它
 *
 * 导出诊断信息那条路。一条运行记录里存的是键（`AutomationRunRecord.windowKey`），
 * 而那次触发开出来的会话叫 `auto-<taskId>-<窗口起点>`（`dispatch.ts`）——要把一条
 * 运行记录接回它那次会话，只能从键里把起点取回来。
 *
 * ## 为什么不拿 0 顶上
 *
 * 认不出来时返回 `undefined`，调用方据此跳过这一条。返回 0 的话，下游会拿它拼出
 * 一条 `auto-<taskId>-0` 去读盘——那条会话不存在，于是包里多一条"读不出来"的说明，
 * 指向一个从来没有过的东西。**一句凭空的坏消息比缺席难查得多。**
 *
 * ## 为什么从右边切一刀，不按段数拆
 *
 * 末段是纯数字、由 `idempotencyKeyOf` 自己拼上去的，从右边那一刀永远切得准；
 * 而按段数去判会把「将来键里多一段」变成一次静默的认不出来。
 */
export function windowStartOfKey(key: string): number | undefined {
  if (!key.startsWith(KEY_PREFIX)) {
    return undefined;
  }
  const cut = key.lastIndexOf(':');
  // 只剩前缀那一个冒号，即整段窗口起点都不在。
  if (cut < KEY_PREFIX.length) {
    return undefined;
  }
  const tail = key.slice(cut + 1);
  // `Number('')` 是 0、`Number(' 7 ')` 是 7——两个都得挡掉，否则"认不出来"会变成一个数。
  if (!/^\d+$/.test(tail)) {
    return undefined;
  }
  return Number(tail);
}

const windowAt = (taskId: string, startEpochMs: number): ScheduleWindow => ({
  startEpochMs,
  idempotencyKey: idempotencyKeyOf(taskId, startEpochMs),
});

// ---------------------------------------------------------------------------
// 时区原语：本地民用时刻 ↔ 绝对时刻
// ---------------------------------------------------------------------------

interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

interface LocalFields extends CivilDate {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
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
  // 时区标识非法时 `Intl` 直接抛 `RangeError`，这正是我们要的 fail-closed。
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

/** `new Date(epochMs)` 是**纯转换**（给定数字 → 同一个值），不是取当前时间。 */
function localFieldsOf(epochMs: number, timeZone: string): LocalFields {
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

const civilKeyOf = (fields: LocalFields): string =>
  `${fields.year}-${fields.month}-${fields.day} ${fields.hour}:${fields.minute}`;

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

/**
 * 本地民用时刻 → 绝对时刻。夏令时的两种病态在这里**各有明确处置**，不许看运气。
 *
 * **回拨（重复的一小时）取第一次。** 用户配的是"每天一次"，一天跑两次是**多跑**，
 * 而多跑是有副作用的：模型配额、对外写入、桌面通知都会翻倍，且幂等键键在绝对时刻上，
 * 两次是两个不同的键——靠幂等一层兜不住，必须在窗口枚举这一层就只产出一个。
 * 反过来"取第二次"只是把窗口整体推晚一小时，没有任何好处。
 *
 * **前拨（缺失的一小时）顺移到跳变后的第一瞬。** 备选是"这天不跑"，而
 * **静默不跑是无人值守最坏的失败**：一年一次、不声不响地漏掉一天，用户只会以为任务坏了。
 * 顺移最迟 59 分钟，且运行记录上看得见时刻不对，是可诊断的。
 */
export function resolveLocalDateTime(
  date: LocalDate,
  time: LocalTimeOfDay,
  timeZone: string,
): LocalResolution {
  return resolveCivil(parseLocalDate(date), time, timeZone);
}

function resolveCivil(civil: CivilDate, time: LocalTimeOfDay, timeZone: string): LocalResolution {
  const guess = Date.UTC(civil.year, civil.month - 1, civil.day, time.hour, time.minute);
  const wanted = `${civil.year}-${civil.month}-${civil.day} ${time.hour}:${time.minute}`;
  /*
   * 两个候选来自**跳变两侧**的偏移，各自往前推一天、往后推一天去取——不能拿
   * `offsetAt(guess)` 迭代出第二个候选：回拨那一小时里 `guess` 两侧的偏移相同，
   * 迭代法会收敛到同一个值，于是"重复的那一小时"永远判不出来（这条是实测踩到的）。
   * ±1 天足以夹住任何一次跳变，也不会同时夹进两次。
   */
  const first = guess - offsetAt(guess - DAY_MS, timeZone);
  const second = guess - offsetAt(guess + DAY_MS, timeZone);
  const hits = [...new Set([first, second])]
    .filter((candidate) => civilKeyOf(localFieldsOf(candidate, timeZone)) === wanted)
    .sort((a, b) => a - b);

  const [earliest, latest] = hits;
  if (earliest !== undefined && latest !== undefined) {
    return { kind: 'ambiguous', epochMs: earliest, discardedEpochMs: latest };
  }
  if (earliest !== undefined) {
    return { kind: 'exact', epochMs: earliest, discardedEpochMs: null };
  }
  return {
    kind: 'skipped',
    epochMs: gapLandingOf(first, second, timeZone),
    discardedEpochMs: null,
  };
}

function gapLandingOf(first: number, second: number, timeZone: string): number {
  const lo = Math.min(first, second);
  const hi = Math.max(first, second);
  // 两个候选偏移相同却都对不上，说明这不是一次跳变造成的空洞；退到较晚的候选，
  // 保证仍有一个确定的落点，而不是把"没有落点"这种状态泄漏给调用方。
  if (lo === hi || offsetAt(lo, timeZone) === offsetAt(hi, timeZone)) {
    return hi;
  }
  return findTransition(lo, hi, timeZone);
}

// ---------------------------------------------------------------------------
// 民用日历算术（与时区无关，纯 UTC 字段运算）
// ---------------------------------------------------------------------------

function parseLocalDate(date: LocalDate): CivilDate {
  const parts = date.split('-');
  const [year, month, day] = [Number(parts[0]), Number(parts[1]), Number(parts[2])];
  const shaped = parts.length === 3 && parts[0]?.length === 4;
  const sane = isIntegerWithin(year, 1970, 9999) && isIntegerWithin(month, 1, 12);
  if (!shaped || !sane || !isIntegerWithin(day, 1, daysInMonth(year, month))) {
    throw new Error(`生效区间的日期必须写成 YYYY-MM-DD 且真实存在，收到的是：${date}`);
  }
  return { year, month, day };
}

const civilOf = (epochDayMs: number): CivilDate => {
  const moment = new Date(epochDayMs);
  return {
    year: moment.getUTCFullYear(),
    month: moment.getUTCMonth() + 1,
    day: moment.getUTCDate(),
  };
};

const civilToUtc = (civil: CivilDate): number => Date.UTC(civil.year, civil.month - 1, civil.day);

const shiftDays = (civil: CivilDate, days: number): CivilDate =>
  civilOf(civilToUtc(civil) + days * DAY_MS);

const weekdayOf = (civil: CivilDate): number => new Date(civilToUtc(civil)).getUTCDay();

const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

const localCivilOf = (epochMs: number, timeZone: string): CivilDate => {
  const fields = localFieldsOf(epochMs, timeZone);
  return { year: fields.year, month: fields.month, day: fields.day };
};

function matchesCadence(cadence: CalendarCadence, civil: CivilDate): boolean {
  if (cadence.unit === 'daily') {
    return true;
  }
  if (cadence.unit === 'weekly') {
    return weekdayOf(civil) === cadence.weekday;
  }
  // 没有这一天的月份**整月不触发**。备选是"落到月末"，那会让"每月 31 日"在二月变成 28 日、
  // 在四月变成 30 日——用户没这么说，而且那种偏移是静默的。
  return civil.day === cadence.dayOfMonth;
}

// ---------------------------------------------------------------------------
// 窗口枚举
// ---------------------------------------------------------------------------

const periodMsOf = (trigger: IntervalTrigger): number =>
  trigger.every * (trigger.unit === 'hours' ? HOUR_MS : MINUTE_MS);

function calendarWindowNear(
  trigger: CalendarTrigger,
  from: number,
  timeZone: string,
  direction: 1 | -1,
): number | null {
  let civil = localCivilOf(from, timeZone);
  for (let step = 0; step < CALENDAR_SCAN_LIMIT; step += 1) {
    if (matchesCadence(trigger.cadence, civil)) {
      const start = resolveCivil(civil, trigger.at, timeZone).epochMs;
      if (direction === -1 ? start <= from : start > from) {
        return start;
      }
    }
    civil = shiftDays(civil, direction);
  }
  return null;
}

function rawWindowAtOrBefore(
  trigger: ScheduleTrigger,
  at: number,
  timeZone: string,
): number | null {
  if (trigger.kind === 'webhook') {
    return null;
  }
  if (trigger.kind === 'once') {
    return trigger.atEpochMs <= at ? trigger.atEpochMs : null;
  }
  if (trigger.kind === 'interval') {
    const period = periodMsOf(trigger);
    if (at < trigger.anchorEpochMs) {
      return null;
    }
    return trigger.anchorEpochMs + Math.floor((at - trigger.anchorEpochMs) / period) * period;
  }
  return calendarWindowNear(trigger, at, timeZone, -1);
}

function rawWindowAfter(trigger: ScheduleTrigger, at: number, timeZone: string): number | null {
  if (trigger.kind === 'webhook') {
    return null;
  }
  if (trigger.kind === 'once') {
    return trigger.atEpochMs > at ? trigger.atEpochMs : null;
  }
  if (trigger.kind === 'interval') {
    const period = periodMsOf(trigger);
    if (at < trigger.anchorEpochMs) {
      return trigger.anchorEpochMs;
    }
    const steps = Math.floor((at - trigger.anchorEpochMs) / period) + 1;
    return trigger.anchorEpochMs + steps * period;
  }
  return calendarWindowNear(trigger, at, timeZone, 1);
}

interface Bounds {
  readonly from: number;
  readonly untilExclusive: number;
}

/** 生效区间两端都按本地日解释：起始日的本地 00:00 起，末尾日的本地一整天都还算数。 */
function boundsOf(range: EffectiveRange, timeZone: string): Bounds {
  const midnight: LocalTimeOfDay = { hour: 0, minute: 0 };
  const from =
    range.fromDate === null
      ? Number.NEGATIVE_INFINITY
      : resolveCivil(parseLocalDate(range.fromDate), midnight, timeZone).epochMs;
  const untilExclusive =
    range.untilDate === null
      ? Number.POSITIVE_INFINITY
      : resolveCivil(shiftDays(parseLocalDate(range.untilDate), 1), midnight, timeZone).epochMs;
  return { from, untilExclusive };
}

function windowAtOrBefore(
  task: ScheduledTask,
  at: number,
  bounds: Bounds,
  tz: string,
): number | null {
  const ceiling = Math.min(at, bounds.untilExclusive - 1);
  if (ceiling < bounds.from) {
    return null;
  }
  const start = rawWindowAtOrBefore(task.trigger, ceiling, tz);
  return start === null || start < bounds.from ? null : start;
}

function windowAfter(task: ScheduledTask, at: number, bounds: Bounds, tz: string): number | null {
  const floor = Math.max(at, bounds.from - 1);
  const start = rawWindowAfter(task.trigger, floor, tz);
  if (start === null || start >= bounds.untilExclusive || start < bounds.from) {
    return null;
  }
  return start;
}

// ---------------------------------------------------------------------------
// 判定
// ---------------------------------------------------------------------------

interface Elapsed {
  /** 已过去的窗口，**降序**（最新的在前）。 */
  readonly starts: readonly number[];
  readonly truncated: boolean;
}

/**
 * 收集 `(lower, now]` 之间已经过去的窗口。
 *
 * 从 `now` 往回走而不是从 `lower` 往前走：这样"最新那个"第一步就拿到了，而它是唯一
 * 可能还在宽限窗里的候选（越早的窗口离 `now` 越远，单调）。停机很久时也不必先枚举
 * 十万个窗口才知道该跑哪一个。
 */
function collectElapsed(
  task: ScheduledTask,
  lower: number,
  now: number,
  bounds: Bounds,
  tz: string,
): Elapsed {
  const starts: number[] = [];
  let probe = now;
  let truncated = false;
  for (;;) {
    const start = windowAtOrBefore(task, probe, bounds, tz);
    const previous = starts[starts.length - 1];
    // 严格递减是循环的终止条件之一：夏令时顺移理论上可能让某一步不再前进。
    if (start === null || start <= lower || (previous !== undefined && start >= previous)) {
      break;
    }
    if (starts.length >= MAX_MISSED_WINDOWS + 1) {
      truncated = true;
      break;
    }
    starts.push(start);
    probe = start - 1;
  }
  return { starts, truncated };
}

/**
 * 语义二 + 语义三：宽限窗划出"到点"与"错过"的分界，分界之外的一律**跳过、不补跑**。
 *
 * 没有宽限窗这条判据，两种都说得通的实现分别是灾难：要求 `now` 与窗口逐毫秒相等 →
 * **永远不跑**；只要窗口过去了就跑 → **醒一次跑一次**。
 *
 * 不补跑的理由是形态而不是洁癖：补跑会同时撞上并发上限与限流闸，结果是排队雪崩加 429，
 * 而且用户当天第一句话会排在这堆补跑后面。
 */
function classifyElapsed(
  elapsed: Elapsed,
  now: number,
  graceMs: number,
): { dueStart: number | null; missedStarts: number[] } {
  const newest = elapsed.starts[0];
  const withinGrace = newest !== undefined && now - newest <= graceMs;
  const dueStart = withinGrace && newest !== undefined ? newest : null;
  const rest = dueStart === null ? elapsed.starts : elapsed.starts.slice(1);
  return { dueStart, missedStarts: [...rest].reverse() };
}

/**
 * 语义一：**每个 tick 按墙钟重新判**。
 *
 * 刻意不提供"算出下次时刻然后 `setTimeout(delta)`"那种形状。理由是两件同时存在的事实：
 * Node 的定时器在 Darwin 上**不计休眠**，跨一次合盖会晚若干小时才醒；跨夏令时会漂一小时。
 * 按墙钟重判是唯一同时解决这两件事的形状——它不持有任何"还差多久"的状态，
 * 所有结论都从「当下的墙钟」与「上次判到哪」现算，因此机器睡了多久、时钟被谁改过都不影响。
 *
 * 调用方每拍传入新的墙钟读数，把返回的 `cursor` 持久化后于下一拍传回。
 */
export function evaluateSchedule(
  task: ScheduledTask,
  cursor: ScheduleCursor,
  now: WallClockReading,
): ScheduleDecision {
  assertValidTask(task);
  const tz = now.timeZone;
  const graceMs = task.graceSeconds * SECOND_MS;
  const bounds = boundsOf(task.effectiveRange, tz);

  // 从未判过时下界取 `now - grace`：没有历史就没有"错过"可言，
  // 一个刚建好的任务不该把它生效区间里的每个窗口都报成错过。
  const lower = cursor.lastEvaluatedEpochMs ?? now.epochMs - graceMs;
  const elapsed = collectElapsed(task, lower, now.epochMs, bounds, tz);
  const { dueStart, missedStarts } = classifyElapsed(elapsed, now.epochMs, graceMs);
  const nextStart = windowAfter(task, now.epochMs, bounds, tz);

  return {
    due: dueStart === null ? null : windowAt(task.taskId, dueStart),
    missed: missedStarts.map((start) => windowAt(task.taskId, start)),
    missedTruncated: elapsed.truncated,
    next: nextStart === null ? null : windowAt(task.taskId, nextStart),
    // 到点的那个窗口还没跑，这一拍不算耗尽——否则调用方会在运行之前就把任务停用。
    // Webhook 没有时间窗口，等的是调用，同样不算耗尽。
    exhausted: task.trigger.kind !== 'webhook' && dueStart === null && nextStart === null,
    cursor: { lastEvaluatedEpochMs: now.epochMs },
  };
}

// ---------------------------------------------------------------------------
// 校验：fail-closed
// ---------------------------------------------------------------------------

const isIntegerWithin = (value: number, min: number, max: number): boolean =>
  Number.isInteger(value) && value >= min && value <= max;

/**
 * 定义不合法时**抛错**而不是安静地不产出窗口。
 *
 * 任务定义来自用户可直接编辑的 `DocStore` 文档，TypeScript 对一份手改的 JSON 帮不上忙；
 * "算不出窗口"与"这份定义是坏的"必须是两种可分辨的结局，否则一个手滑的字段会变成
 * 一个永远安静不跑的任务，而没有任何一处说得出为什么。
 */
function assertValidTask(task: ScheduledTask): void {
  if (!isIntegerWithin(task.graceSeconds, 0, 24 * 60 * 60)) {
    throw new Error('宽限窗必须是 0 到 86400 之间的整秒数。');
  }
  assertValidTrigger(task.trigger);
  boundsOf(task.effectiveRange, 'UTC');
}

function assertValidTrigger(trigger: ScheduleTrigger): void {
  if (trigger.kind === 'webhook') {
    return;
  }
  if (trigger.kind === 'once') {
    if (!Number.isFinite(trigger.atEpochMs)) {
      throw new Error('单次触发的时刻必须是一个有效的时间点。');
    }
    return;
  }
  if (trigger.kind === 'interval') {
    if (!isIntegerWithin(trigger.every, 1, 100_000) || !Number.isFinite(trigger.anchorEpochMs)) {
      throw new Error('按间隔触发的间隔必须是正整数，且必须有一个有效的起算时间点。');
    }
    return;
  }
  if (!isIntegerWithin(trigger.at.hour, 0, 23) || !isIntegerWithin(trigger.at.minute, 0, 59)) {
    throw new Error('周期触发的时刻必须是合法的 24 小时制时分。');
  }
  assertValidCadence(trigger.cadence);
}

function assertValidCadence(cadence: CalendarCadence): void {
  if (cadence.unit === 'weekly' && !isIntegerWithin(cadence.weekday, 0, 6)) {
    throw new Error('每周触发的星期必须是 0（周日）到 6（周六）之间的整数。');
  }
  if (cadence.unit === 'monthly' && !isIntegerWithin(cadence.dayOfMonth, 1, 31)) {
    throw new Error('每月触发的日期必须是 1 到 31 之间的整数。');
  }
}
