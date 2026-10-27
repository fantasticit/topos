import { expect, it } from 'vitest';
import { calendarPreview } from '@/surface/model/calendar-preview.js';
import type { CalendarItem } from '@/types.js';
it('按日期分组，未结束的高优先级优先，同级按截止时间排序，不修改原记录', () => {
  const item = (
    id: string,
    priority: CalendarItem['priority'],
    dueAt: number | null,
    status: CalendarItem['status'] = 'open',
  ) => ({ id, title: id, date: '2026-09-29', priority, dueAt, status }) as CalendarItem;
  const items = [
    item('low', 'low', null),
    item('done', 'high', 1, 'done'),
    item('later', 'high', 3),
    item('earlier', 'high', 2),
    { ...item('next', 'normal', null), date: '2026-09-30' },
  ];
  const before = JSON.stringify(items);
  const result = calendarPreview(items);
  expect(result.get('2026-09-29')?.map((one) => one.id)).toEqual([
    'earlier',
    'later',
    'low',
    'done',
  ]);
  expect(result.get('2026-09-30')?.map((one) => one.id)).toEqual(['next']);
  expect(JSON.stringify(items)).toBe(before);
});
