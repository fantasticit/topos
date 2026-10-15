import { afterEach, expect, it, vi } from 'vitest';
afterEach(() => {
  sessionStorage.clear();
  vi.resetModules();
});
it('独立加载的提醒和日历模块共享定位请求，重新加载后不会重复覆盖已保存视图', async () => {
  vi.resetModules();
  const reminder = (await import('@/surface/model/navigation.js')).calendarNavigation;
  vi.resetModules();
  const calendar = (await import('@/surface/model/navigation.js')).calendarNavigation;
  expect(reminder).not.toBe(calendar);
  const listener = vi.fn();
  const off = calendar.subscribe(listener);
  reminder.open('2026-10-15');
  expect(listener).toHaveBeenCalledOnce();
  const target = calendar.snapshot()!;
  expect(target.day).toBe('2026-10-15');
  expect(calendar.claim(target)).toBe(true);
  vi.resetModules();
  const reopened = (await import('@/surface/model/navigation.js')).calendarNavigation;
  expect(reopened.claim(reopened.snapshot()!)).toBe(false);
  off();
  listener.mockClear();
  reminder.open('2026-10-16');
  expect(listener).not.toHaveBeenCalled();
  expect(reopened.claim(reopened.snapshot()!)).toBe(true);
});
