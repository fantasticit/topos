import { expect, it } from 'vitest';
import { visibleActivityMonths } from '@/features/diagnostics/model/activity-months.js';

it('相邻标签过近时保留后一个，空间变大后恢复前一个', () => {
  const first = { day: '2026-05-30', left: 0, right: 24 };
  const second = { day: '2026-06-01', left: 14, right: 38 };
  expect(visibleActivityMonths([first, second])).toEqual([second.day]);
  expect(visibleActivityMonths([first, { ...second, left: 40, right: 64 }])).toEqual([
    first.day,
    second.day,
  ]);
});
it('连续碰撞按最新可见标签判定，空数据不生成标签', () => {
  expect(visibleActivityMonths([])).toEqual([]);
  expect(
    visibleActivityMonths([
      { day: 'a', left: 0, right: 24 },
      { day: 'b', left: 14, right: 38 },
      { day: 'c', left: 40, right: 64 },
    ]),
  ).toEqual(['a', 'c']);
});
