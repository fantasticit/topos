/**
 * 日键与连续天数。
 *
 * 单独成模块的理由很实在：**连续天数是这一整块里最容易算错、且错了最不容易被发现
 * 的一项**。跨天、断档、同一天多次、跨时区边界，四种情形各有各的错法，而错出来的
 * 数字看着都很正常。抽成不吃事件、只吃日键的纯函数之后，它才测得到点子上。
 */
import type { DayKey } from './types.js';

const MS_PER_DAY = 86_400_000;
const MS_PER_MINUTE = 60_000;

/**
 * epoch 毫秒 → 日键。
 *
 * 偏移是**参数**，不在这里读本机时区：折叠是纯函数，读一次机器状态就等于同一份
 * 日志在两台机器上给出不同的连续天数。
 */
export function dayKeyOf(at: number, timeZoneOffsetMinutes = 0): DayKey {
  const shifted = new Date(at + timeZoneOffsetMinutes * MS_PER_MINUTE);
  const year = String(shifted.getUTCFullYear()).padStart(4, '0');
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 日键 → 第几天（epoch 起的整数）。
 *
 * 走 `Date.UTC` 而不是「减一天再比字符串」：月末与闰年的进位交给日历实现，
 * 自己算月份天数是这类代码最经典的错法。
 */
function dayIndexOf(key: DayKey): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (match === null) {
    return undefined;
  }
  const [, year, month, day] = match;
  const ms = Date.UTC(Number(year), Number(month) - 1, Number(day));
  return Number.isNaN(ms) ? undefined : Math.round(ms / MS_PER_DAY);
}

/**
 * 最长连续活跃天数。
 *
 * **重复的日键不影响结果**，靠的是「差恰好为 1 才算接上」这条判据本身：排完序之后
 * 同一天的第二次出现差值为 0，既接不上也不打断。
 *
 * 这里**刻意没有先去重**。原先有一步 `new Set`，变异检验证明它删掉之后一条用例都不红
 * ——它不是防御，是纯粹的死代码。判据自己扛得住重复，就不该再摆一层看起来在扛的东西。
 */
export function longestStreakOf(days: Iterable<DayKey>): number {
  const indexes = [...days]
    .map(dayIndexOf)
    .filter((index): index is number => index !== undefined)
    .sort((left, right) => left - right);

  let longest = 0;
  let current = 0;
  let previous: number | undefined;
  for (const index of indexes) {
    current = previous !== undefined && index - previous === 1 ? current + 1 : 1;
    previous = index;
    longest = Math.max(longest, current);
  }
  return longest;
}

/**
 * 到 `endDay` 为止的连续活跃天数。
 *
 * 这一条曾经刻意缺席，注释写着「真需要时再加，那时它会带着调用者一起进来」——
 * 现在个人资料页就是那个调用者（`topos-observability` §9.0）。`longestStreakOf`
 * 只答得出「历史最长」，而页面上那两个数字经常不相等。
 *
 * ## 截止日是参数，不读时钟
 *
 * 与 `dayKeyOf` 的时区偏移同一条理由：折叠是纯函数，读一次机器状态就等于同一份日志
 * 在两台机器上给出不同的答案。「今天是哪天」由调用方回答。
 *
 * ## 不替调用方「宽限」
 *
 * `endDay` 当天没活动即为 0。「今天还没过完，不该算断」是一个**产品决定**，不是日历
 * 事实——埋进这里，这个数字的含义就再也说不清了。想宽限的调用方把 `endDay` 往前挪
 * 一天即可；而想要严格语义的调用方，没有任何办法把已经埋进去的宽限再取出来。
 *
 * **重复日键不影响结果**，与 `longestStreakOf` 同一条判据（差恰好为 1 才算接上，
 * 同一天的第二次出现差值为 0，既接不上也不打断）。这里同样**不先去重**。
 */
export function streakEndingOn(days: Iterable<DayKey>, endDay: DayKey): number {
  const end = dayIndexOf(endDay);
  if (end === undefined) {
    return 0;
  }
  const active = new Set(
    [...days].map(dayIndexOf).filter((index): index is number => index !== undefined),
  );

  let streak = 0;
  while (active.has(end - streak)) {
    streak += 1;
  }
  return streak;
}
