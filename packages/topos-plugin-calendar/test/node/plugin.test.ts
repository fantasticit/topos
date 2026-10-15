import { expect, it } from 'vitest';
import { calendarControl, calendarToolExtension } from '@/node/index.js';
it('停用后控制面与已装配的工具均拒绝访问且不改已有数据', async () => {
  const memory = new Map<string, string>();
  const docs = {
    read: async (key: string) => memory.get(key) ?? null,
    write: async (key: string, value: string) => {
      memory.set(key, value);
    },
  };
  let enabled = true;
  const host = {
    userId: 'user',
    process: { docs },
    platform: { isCapabilityEnabled: async () => enabled },
  };
  const draft = { title: '评审', date: '2026-09-29' };
  await calendarControl.handle(host, 'calendar.save', draft);
  const tools = await calendarToolExtension({
    owner: host,
    enabled: () => host.platform.isCapabilityEnabled(),
  })({} as never);
  enabled = false;
  const before = [...memory.entries()];
  await expect(calendarControl.handle(host, 'calendar.list', {})).rejects.toThrow();
  const save = tools.find((tool) => tool.name === 'calendar_save')!;
  expect((await save.execute(draft, {} as never)).ok).toBe(false);
  expect([...memory.entries()]).toEqual(before);
  expect(calendarToolExtension()({} as never)).toEqual([]);
  enabled = true;
  expect(await calendarControl.handle(host, 'calendar.list', {})).toMatchObject({
    items: [expect.objectContaining(draft)],
  });
});
