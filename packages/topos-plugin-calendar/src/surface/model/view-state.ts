import type { CalendarViewState } from '../ui/CalendarPage.js';

const KEY = 'topos.calendar.view';

export function savedCalendarView(): CalendarViewState | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as CalendarViewState | null;
    return value !== null &&
      /^\d{4}-\d{2}-\d{2}$/.test(value.day) &&
      ['day', 'month', 'list'].includes(value.mode) &&
      ['all', 'open', 'done'].includes(value.filter)
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

export function saveCalendarView(value: CalendarViewState): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // 浏览器禁止本地存储时，当前挂载期间仍由组件保存视图。
  }
}
