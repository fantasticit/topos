import { expect, it } from 'vitest';
import { calendarItems } from '@/surface/data/calendar-response.js';
it('拒绝缺少计划日期的事项，防止无效宿主数据进入月历计算', () => {
  expect(() => calendarItems({ items: [{ id: 'one', title: '事项' }] })).toThrow();
});
