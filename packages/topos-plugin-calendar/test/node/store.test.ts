import { describe, expect, it } from 'vitest';
import { calendarStore } from '@/node/store.js';
import { userDataDocKey } from '@topos/plugin-node-api';

function setup() {
  const memory = new Map<string, string>();
  const docs = {
    read: async (key: string) => memory.get(key) ?? null,
    write: async (key: string, value: string) => {
      memory.set(key, value);
    },
  };
  return { docs, store: calendarStore(docs, 'user', () => 1000) };
}
const draft = {
  title: '评审',
  date: '2026-09-25',
  priority: 'high',
  notes: '',
  dueAt: null,
  remindAt: 500,
  workspaceId: null,
};
describe('个人事项持久化', () => {
  it('并发新增后重新读取不丢事项，完成时记录真实时间', async () => {
    const { docs, store } = setup();
    const [first, second] = await Promise.all([
      store.save(draft),
      store.save({ ...draft, title: '计划' }),
    ]);
    expect((await calendarStore(docs, 'user').list()).map((one) => one.id)).toEqual([
      first.id,
      second.id,
    ]);
    const completed = await store.save({ ...first, status: 'done' });
    expect(completed.completedAt).toBe(1000);
    expect(completed.revision).toBe(2);
    expect(await calendarStore(docs, 'another').list()).toEqual([]);
  });
});

it('拒绝无效日历日期和陈旧覆盖，失败不改变记录', async () => {
  const { store } = setup();
  await expect(store.save({ ...draft, date: '2026-02-30' })).rejects.toThrow();
  const first = await store.save(draft);
  const second = await store.save({ ...first, priority: 'low' });
  await expect(store.save({ ...first, title: '过期修改' })).rejects.toThrow();
  await expect(store.save({ ...second, priority: 'urgent' })).rejects.toThrow();
  expect(await store.list()).toEqual([second]);
});

it('仅未完成且未确认的到期事项需提醒，改提醒时间重新启用，删除立即失效', async () => {
  const { store } = setup();
  const first = await store.save(draft);
  expect((await store.reminders()).map((one) => one.id)).toEqual([first.id]);
  await store.receipt(first.id, first.remindAt, 'acknowledged', first.revision);
  expect(await store.reminders()).toEqual([]);
  const later = await store.save({ ...first, remindAt: 800 });
  expect((await store.reminders()).map((one) => one.id)).toEqual([first.id]);
  await store.save({ ...later, status: 'done' });
  expect(await store.reminders()).toEqual([]);
  await expect(store.remove(first.id, first.revision)).rejects.toThrow();
  await store.remove(first.id, later.revision + 1);
  expect(await store.list()).toEqual([]);
});

it('旧提醒回执不能确认重新启用的同时间提醒', async () => {
  const { store } = setup();
  const first = await store.save(draft);
  const done = await store.save({ ...first, status: 'done' });
  const reopened = await store.save({ ...done, status: 'open' });
  await store.receipt(first.id, first.remindAt, 'acknowledged', first.revision);
  expect((await store.reminders()).map((one) => one.id)).toEqual([reopened.id]);
});

it('按平台用户数据目录持久化并隔离不同用户，接受平台支持的中文标识', async () => {
  const { docs } = setup();
  const first = calendarStore(docs, '用户甲', () => 1000);
  const item = await first.save(draft);
  const persisted = await docs.read(userDataDocKey('用户甲', 'calendar', 'items.json'));
  expect(JSON.parse(persisted ?? 'null')).toMatchObject({ items: [item] });
  expect(await calendarStore(docs, '用户甲').list()).toEqual([item]);
  expect(await calendarStore(docs, '用户乙').list()).toEqual([]);
});

it('继续读取旧版已存在的事项文档', async () => {
  const { docs, store } = setup();
  const item = {
    ...draft,
    id: 'existing-item',
    revision: 3,
    status: 'open',
    createdAt: 100,
    updatedAt: 500,
    completedAt: null,
    acknowledgedAt: null,
    notifiedAt: null,
  };
  // 固定旧版落盘位置的测试夹具，验证公共目录接口接入后已有记录仍可读取。
  await docs.write('users/user/calendar/items.json', JSON.stringify({ version: 1, items: [item] }));
  expect(await store.list()).toEqual([item]);
});
