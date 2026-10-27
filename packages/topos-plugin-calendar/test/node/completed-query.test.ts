import { expect, it } from 'vitest';
import { calendarTools, runCalendar } from '@/node/control.js';
import { calendarStore } from '@/node/store.js';

function fixture() {
  const times = [1790783999999, 1790784000000, 1793462399999, 1793462400000];
  const items = times.map((completedAt, index) => ({
    id: String(index),
    status: 'done',
    date: '2026-09-01',
    completedAt,
  }));
  const records = [...items, { id: 'no-completion', status: 'open', completedAt: null }];
  const store = calendarStore(
    {
      read: async () => JSON.stringify({ version: 1, items: records }),
      write: async () => {
        throw new Error('查询不得写入');
      },
    },
    'user',
  );
  return store;
}
it('完成月份按指定当地日期筛选，覆盖月初零点并排除下月零点', async () => {
  const result = (await runCalendar(fixture(), 'list', {
    completedMonth: '2026-10',
    timeZone: 'Asia/Taipei',
  })) as { items: { id: string }[]; timeZone: string };
  expect(result.items.map((one) => one.id)).toEqual(['1', '2']);
  expect(result.timeZone).toBe('Asia/Taipei');
});
it('完成日期字符串使用左闭右开边界，拒绝数字时间戳', async () => {
  const store = fixture();
  const dates = (await runCalendar(store, 'list', {
    completedFrom: '2026-10-01',
    completedTo: '2026-11-01',
    timeZone: 'Asia/Taipei',
  })) as { items: { id: string }[] };
  expect(dates.items.map((one) => one.id)).toEqual(['1', '2']);
  await expect(runCalendar(store, 'list', { completedFrom: 1790784000000 })).rejects.toThrow();
  await expect(runCalendar(store, 'list', { completedTo: 1793462400000 })).rejects.toThrow();
});
it('AI真实工具支持一个完成月份参数；无效月份、日期、时区和反向范围拒收', async () => {
  const tool = calendarTools(fixture()).find((one) => one.name === 'calendar_list')!;
  const result = await tool.execute(
    { completedMonth: '2026-10', timeZone: 'Asia/Taipei' },
    {} as never,
  );
  expect(result.ok).toBe(true);
  expect(JSON.parse(result.output).items.map((one: { id: string }) => one.id)).toEqual(['1', '2']);
  for (const input of [
    { completedMonth: '2026-13' },
    { completedFrom: '2026-02-30' },
    { completedMonth: '2026-10', timeZone: 'invalid-zone' },
    { completedFrom: '2026-11-01', completedTo: '2026-10-01' },
    { completedMonth: '2026-10', completedFrom: '2026-10-01' },
  ]) {
    expect((await tool.execute(input, {} as never)).ok).toBe(false);
  }
});
it('夏令时日期按日历日比较，不按固定24小时换算', async () => {
  const items = [
    { id: 'inside', completedAt: Date.parse('2026-03-09T03:59:59Z') },
    { id: 'outside', completedAt: Date.parse('2026-03-09T04:00:00Z') },
  ];
  const store = calendarStore(
    { read: async () => JSON.stringify({ version: 1, items }), write: async () => undefined },
    'user',
  );
  const result = (await runCalendar(store, 'list', {
    completedFrom: '2026-03-08',
    completedTo: '2026-03-09',
    timeZone: 'America/New_York',
  })) as { items: { id: string }[] };
  expect(result.items.map((one) => one.id)).toEqual(['inside']);
});
