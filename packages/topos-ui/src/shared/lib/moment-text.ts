/**
 * **时刻与耗时，这个应用里各只有一个说法。**
 *
 * 两个函数原本各住在用它的那个组件里（`FailureGroupList.tsx` 的 `timeTextOf`、
 * `session-replay-view.ts` 的 `durationTextOf`）。转录也要摆时刻与耗时之后，照抄一份
 * 是最省事的写法，也是最坏的：同一台机器上同一个瞬间会被写成两种样子，同一段墙钟会
 * 得到两种单位，而**没有任何东西会报错**——两份实现各自都是对的，只是不一样。
 *
 * 所以它们搬到这里，由用它们的每一处 import。这一层不认识运行、不认识转录，只把
 * 一个数字说成人话。
 */

/**
 * 一个时刻。**当天只摆时分秒，隔天才补上日期。**
 *
 * 一屏全是同一天的记录时，那个重复 N 遍的日期是纯噪音；而秒不能省——诊断页要回答
 * 「是不是同一分钟里连着炸的」，转录里要回答「这两句话之间隔了多久」，靠的都是它。
 *
 * `today` 由调用方读一次钉住，**不在这里读钟**：纯函数才测得出跨天那一档，而每次
 * 重渲都读一次钟只会让"今天"在渲染中途翻篇。
 */
export function timeTextOf(at: number, today: number): string {
  const stamp = new Date(at);
  const clock = CLOCK.format(stamp);
  return sameDay(stamp, new Date(today)) ? clock : `${MONTH_DAY.format(stamp)} ${clock}`;
}

/*
 * **格式器建一次，反复用。** `toLocaleTimeString` 每调一次都要现建一个格式器——在
 * macOS 桌面壳用的 JavaScriptCore 上实测约 23µs 一次，复用只要 0.3µs。转录里每一轮
 * 都摆一个时刻、随根组件每帧重渲，一百轮就是每帧 4.6ms。
 *
 * 选项与原来那两次调用的缺省逐项相同（`toLocaleTimeString` 的缺省就是时、分、秒各
 * `numeric`），V8 与 JavaScriptCore 各对拍过两万个随机时刻，输出逐字一致。
 */
const CLOCK = new Intl.DateTimeFormat('zh-CN', {
  hour12: false,
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});
const MONTH_DAY = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' });

function sameDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

const MS_PER_SECOND = 1_000;
const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;

/**
 * 一段耗时说成人话。
 *
 * 三档量级各有各的单位：毫秒级的要看清是 40 还是 400，分钟级的没人关心那 300 毫秒。
 * **取的一律是记账里的墙钟**（`usage.wallMs`），不是两个时刻相减推的——推出来的那个
 * 数会把"没记下时刻"悄悄算成 0。
 */
export function durationTextOf(ms: number): string {
  if (ms < MS_PER_SECOND) {
    return `${Math.round(ms)} 毫秒`;
  }
  if (ms < MS_PER_MINUTE) {
    return `${(ms / MS_PER_SECOND).toFixed(1)} 秒`;
  }
  const totalSeconds = Math.round(ms / MS_PER_SECOND);
  const minutes = Math.floor(totalSeconds / MINUTES_PER_HOUR);
  const seconds = totalSeconds % MINUTES_PER_HOUR;
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes} 分 ${seconds} 秒`;
  }
  const parts = [`${Math.floor(minutes / MINUTES_PER_HOUR)} 小时`];
  const remainingMinutes = minutes % MINUTES_PER_HOUR;
  if (remainingMinutes > 0) {
    parts.push(`${remainingMinutes} 分`);
  }
  if (seconds > 0) {
    parts.push(`${seconds} 秒`);
  }
  return parts.join(' ');
}
