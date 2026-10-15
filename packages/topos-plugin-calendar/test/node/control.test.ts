import { expect, it } from 'vitest';
import { calendarTools, runCalendar } from '@/node/control.js';
import { calendarStore } from '@/node/store.js';

it('AI 与控制面共享记录，按实际完成区间复盘，不把其他日期计划漏掉', async () => {
  const memory = new Map<string, string>();
  const docs = {
    read: async (key: string) => memory.get(key) ?? null,
    write: async (key: string, value: string) => {
      memory.set(key, value);
    },
  };
  const store = calendarStore(docs, 'user', () => Date.parse('2026-10-05T12:00:00Z'));
  const tool = calendarTools(store).find((one) => one.name === 'calendar_save')!;
  const result = await tool.execute(
    { title: '报告', date: '2026-08-01', status: 'done', priority: 'high' },
    {} as never,
  );
  expect(result.ok).toBe(true);
  const found = (await runCalendar(store, 'list', {
    completedMonth: '2026-10',
    timeZone: 'Asia/Taipei',
  })) as {
    items: { id: string; revision: number; completedAt: number }[];
  };
  expect(found.items).toHaveLength(1);
  expect(found.items[0]?.completedAt).toBe(Date.parse('2026-10-05T12:00:00Z'));
  expect(await runCalendar(store, 'list', { completedFrom: '2026-11-01' })).toMatchObject({
    items: [],
  });
  await runCalendar(store, 'remove', found.items[0]!);
  expect(await store.list()).toEqual([]);
});
