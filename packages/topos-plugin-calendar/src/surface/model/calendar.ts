import type { CalendarItem } from '../../types.js';
export type { CalendarItem } from '../../types.js';
export const PRIORITIES = { high: '高', normal: '普通', low: '低' };
export type StatusFilter = 'all' | 'open' | 'done';
export function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function dayDate(day: string): Date {
  return new Date(`${day}T12:00:00`);
}
export function monthDays(day: string): string[] {
  const date = dayDate(day);
  date.setDate(1);
  const month = date.getMonth();
  const offset = (date.getDay() + 6) % 7;
  const last = new Date(date.getFullYear(), month + 1, 0).getDate();
  date.setDate(1 - offset);
  return Array.from({ length: Math.ceil((offset + last) / 7) * 7 }, (_, index) => {
    const one = new Date(date);
    one.setDate(date.getDate() + index);
    return localDay(one);
  });
}
export function moveMonth(day: string, delta: number): string {
  const date = dayDate(day);
  date.setDate(1);
  date.setMonth(date.getMonth() + delta);
  return localDay(date);
}
export function monthItems(
  items: readonly CalendarItem[],
  day: string,
  status: StatusFilter,
): CalendarItem[] {
  const ranks = { high: 0, normal: 1, low: 2 };
  return items
    .filter(
      (one) =>
        one.date.slice(0, 7) === day.slice(0, 7) && (status === 'all' || one.status === status),
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        ranks[a.priority] - ranks[b.priority] ||
        (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity),
    );
}
