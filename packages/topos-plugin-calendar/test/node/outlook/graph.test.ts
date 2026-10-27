import { expect, it } from 'vitest';
import { outlookEvents } from '@/node/outlook/graph.js';
import { calendarStore } from '@/node/store.js';

const event = {
  id: 'meeting-1',
  subject: '评审会议',
  start: { dateTime: '2026-09-29T08:00:00', timeZone: 'UTC' },
  end: { dateTime: '2026-09-29T09:00:00', timeZone: 'UTC' },
  isReminderOn: true,
  reminderMinutesBeforeStart: 15,
  isCancelled: false,
};
it('完整读取分页并保留会议起止与提醒时刻', async () => {
  let calls = 0;
  const fetcher = async () =>
    new Response(
      JSON.stringify(
        ++calls === 1
          ? {
              value: [event],
              '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?$skiptoken=next',
            }
          : { value: [{ ...event, id: 'meeting-2' }] },
      ),
    );
  const result = await outlookEvents(fetcher, 'token', 0, Date.now(), new AbortController().signal);
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({
    externalId: 'meeting-1',
    startAt: Date.UTC(2026, 8, 29, 8),
    endAt: Date.UTC(2026, 8, 29, 9),
    remindAt: Date.UTC(2026, 8, 29, 7, 45),
  });
});
it('拒绝向外部地址发送授权令牌', async () => {
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return new Response(
      JSON.stringify({ value: [], '@odata.nextLink': 'https://127.0.0.1/steal' }),
    );
  };
  await expect(
    outlookEvents(fetcher, 'token', 0, 1, new AbortController().signal),
  ).rejects.toThrow();
  expect(calls).toBe(1);
});
it('同步保持身份、去重与手动事项，取消会议撤销提醒', async () => {
  const files = new Map<string, string>();
  const store = calendarStore(
    {
      read: async (k) => files.get(k) ?? null,
      write: async (k, v) => {
        files.set(k, v);
      },
    },
    'local',
  );
  const manual = await store.save({ title: '手动事项', date: '2026-09-29' });
  const events = await outlookEvents(
    async () => new Response(JSON.stringify({ value: [event] })),
    'token',
    0,
    Date.now(),
    new AbortController().signal,
  );
  await store.importMeetings('outlook', 'account', events, 0, Date.UTC(2027, 0, 1));
  const imported = (await store.list()).find((one) => one.source)!;
  await store.importMeetings('outlook', 'account', events, 0, Date.UTC(2027, 0, 1));
  expect(await store.list()).toEqual([manual, imported]);
  await store.importMeetings('outlook', 'account', [], 0, Date.UTC(2027, 0, 1));
  expect((await store.list())[1]).toMatchObject({
    id: imported.id,
    remindAt: null,
    source: { cancelled: true },
  });
  await expect(
    store.save({ id: imported.id, revision: imported.revision, title: '覆盖会议' }),
  ).rejects.toThrow();
});
