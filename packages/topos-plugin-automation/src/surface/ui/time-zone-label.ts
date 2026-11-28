/** 使用运行环境的本地化时区名称与当前偏移，不改变实际调度标识。 */
export function timeZoneLabel(timeZone: string): string {
  try {
    const now = new Date();
    const name = new Intl.DateTimeFormat('zh-CN', { timeZone, timeZoneName: 'longGeneric' })
      .formatToParts(now)
      .find((part) => part.type === 'timeZoneName')?.value;
    const offset = new Intl.DateTimeFormat('zh-CN', { timeZone, timeZoneName: 'shortOffset' })
      .formatToParts(now)
      .find((part) => part.type === 'timeZoneName')
      ?.value.replace('GMT', 'UTC');
    return `${name}（${offset}）`;
  } catch {
    return '无效时区，请重新选择';
  }
}
