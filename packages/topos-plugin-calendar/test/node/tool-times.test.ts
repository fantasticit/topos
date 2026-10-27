import { expect, it } from 'vitest';
import { calendarTools, runCalendar } from '@/node/control.js';
import { calendarStore } from '@/node/store.js';

const stamp = Date.parse('2026-10-05T10:00:00Z');
function fixture() {
  let document = JSON.stringify({
    version: 1,
    items: [
      {
        id: 'item',
        revision: 1,
        title: '评审',
        date: '2026-10-05',
        priority: 'normal',
        status: 'done',
        notes: '',
        workspaceId: null,
        dueAt: stamp,
        remindAt: stamp,
        completedAt: stamp,
        createdAt: stamp,
        updatedAt: stamp,
        acknowledgedAt: stamp,
        notifiedAt: null,
        source: {
          provider: 'qq',
          account: 'account',
          externalId: 'meeting',
          startAt: stamp,
          endAt: stamp + 3600000,
          allDay: false,
          cancelled: false,
        },
      },
    ],
  });
  const store = calendarStore(
    {
      read: async () => document,
      write: async (_key, value) => {
        document = value;
      },
    },
    'user',
    () => stamp,
  );
  return store;
}
it('AI查询响应的所有时刻包含可读日期和偏移，原控制面仍使用原始时刻', async () => {
  const store = fixture();
  const tool = calendarTools(store).find((one) => one.name === 'calendar_list')!;
  const result = await tool.execute(
    { completedMonth: '2026-10', timeZone: 'Asia/Taipei' },
    {} as never,
  );
  expect(result.ok).toBe(true);
  const data = JSON.parse(result.output);
  for (const key of [
    'dueAt',
    'remindAt',
    'completedAt',
    'createdAt',
    'updatedAt',
    'acknowledgedAt',
  ]) {
    expect(typeof data.items[0][key]).toBe('string');
    expect(Date.parse(data.items[0][key])).toBe(stamp);
    expect(data.items[0][key].endsWith('+08:00')).toBe(true);
  }
  expect(typeof data.now).toBe('string');
  expect(Date.parse(data.items[0].source.startAt)).toBe(stamp);
  expect(Date.parse(data.items[0].source.endAt)).toBe(stamp + 3600000);
  expect(data.items[0].notifiedAt).toBeNull();
  const raw = (await runCalendar(store, 'list', {})) as { items: { dueAt: number }[]; now: number };
  expect(raw.items[0]?.dueAt).toBe(stamp);
  expect(typeof raw.now).toBe('number');
});
it('AI保存使用带时区的日期字符串，返回值可直接回传，数字和无时区时刻拒收', async () => {
  const store = fixture();
  const tool = calendarTools(store).find((one) => one.name === 'calendar_save')!;
  const created = await tool.execute(
    { title: '安排', date: '2026-10-05', dueAt: '2026-10-05T18:00:00+08:00', remindAt: null },
    {} as never,
  );
  expect(created.ok).toBe(true);
  const item = JSON.parse(created.output);
  expect(Date.parse(item.dueAt)).toBe(stamp);
  expect(
    (await tool.execute({ id: item.id, revision: item.revision, dueAt: item.dueAt }, {} as never))
      .ok,
  ).toBe(true);
  expect((await store.list()).find((one) => one.id === item.id)?.dueAt).toBe(stamp);
  for (const dueAt of [stamp, '2026-10-05T18:00:00', '2026-02-30T18:00:00+08:00']) {
    expect((await tool.execute({ title: '无效', date: '2026-10-05', dueAt }, {} as never)).ok).toBe(
      false,
    );
  }
});
