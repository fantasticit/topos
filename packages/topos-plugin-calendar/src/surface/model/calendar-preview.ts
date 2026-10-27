import type { CalendarItem } from '../../types.js';
const RANK = { high: 0, normal: 1, low: 2 };
export const PRIORITY_LABEL = { high: '高优先级', normal: '普通优先级', low: '低优先级' };
export function inactiveItem(item: CalendarItem): boolean {
  return item.status === 'done' || item.source?.cancelled === true;
}
export function calendarPreview(items: readonly CalendarItem[]) {
  const grouped = new Map<string, CalendarItem[]>();
  for (const item of items) {
    const day = grouped.get(item.date) ?? [];
    day.push(item);
    grouped.set(item.date, day);
  }
  for (const day of grouped.values()) {
    day.sort(
      (a, b) =>
        Number(inactiveItem(a)) - Number(inactiveItem(b)) ||
        RANK[a.priority] - RANK[b.priority] ||
        (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) ||
        a.title.localeCompare(b.title, 'zh-CN') ||
        a.id.localeCompare(b.id),
    );
  }
  return grouped;
}
