import { expect, it } from 'vitest';
import { monthDays, localDay, monthItems } from '@/surface/model/calendar.js';

it('闰月与跨年按本地日历展开，高优先级先于同日普通事项', () => {
  expect(monthDays('2024-02-15').filter((one) => one.startsWith('2024-02'))).toHaveLength(29);
  expect(localDay(new Date(2026, 0, 1, 0, 15))).toBe('2026-01-01');
  const rows = [
    { id: 'a', date: '2026-01-01', priority: 'normal', status: 'open', dueAt: null },
    { id: 'b', date: '2026-01-01', priority: 'high', status: 'open', dueAt: null },
    { id: 'c', date: '2025-12-31', priority: 'high', status: 'open', dueAt: null },
  ];
  expect(monthItems(rows as never, '2026-01-01', 'all').map((one) => one.id)).toEqual(['b', 'a']);
});
