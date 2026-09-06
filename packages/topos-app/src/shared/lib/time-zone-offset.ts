/** 浏览器当下的时区偏移（分钟，**东为正**）。`getTimezoneOffset` 的符号是反的。 */
export function timeZoneOffsetMinutes(now: Date = new Date()): number {
  return -now.getTimezoneOffset();
}
