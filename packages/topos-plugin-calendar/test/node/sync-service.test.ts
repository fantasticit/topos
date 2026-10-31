import { afterEach, expect, it, vi } from 'vitest';
import { createCalendarSync, type CalendarSyncPorts } from '@/node/sync-service.js';
import { calendarStore } from '@/node/store.js';
import { userDataDocKey } from '@topos/plugin-node-api';

function fixture() {
  const files = new Map<string, string>();
  const readCalendar = vi.fn(async () => ({
    account: 'local:calendar',
    meetings: [
      {
        externalId: 'meeting',
        title: '评审',
        notes: '',
        startAt: Date.now() + 3600000,
        endAt: Date.now() + 7200000,
        allDay: false,
        cancelled: false,
        remindAt: Date.now() + 2700000,
      },
    ],
  }));
  const ports: CalendarSyncPorts = {
    docs: {
      read: async (key) => files.get(key) ?? null,
      write: async (key, value) => {
        files.set(key, value);
      },
    },
    userId: 'owner',
    enabled: async () => true,
    readCalendar,
  };
  return {
    files,
    ports,
    readCalendar,
    service: createCalendarSync(ports),
    store: calendarStore(ports.docs, 'owner'),
  };
}
afterEach(() => vi.useRealTimers());
it('本地连接直接导入会议并持久化连接，断开后停止自动读取且保留事项', async () => {
  vi.useFakeTimers();
  const { ports, readCalendar, service, store } = fixture();
  await service.connect();
  expect(await service.status()).toMatchObject({ connected: true, lastSync: Date.now() });
  expect(await createCalendarSync(ports).status()).toMatchObject({ connected: true });
  expect((await store.list())[0]?.source).toMatchObject({
    provider: 'outlook',
    account: 'local:calendar',
    externalId: 'meeting',
  });
  service.start();
  await vi.advanceTimersByTimeAsync(300000);
  expect(readCalendar).toHaveBeenCalledTimes(2);
  await service.disconnect();
  await vi.advanceTimersByTimeAsync(300000);
  expect(readCalendar).toHaveBeenCalledTimes(2);
  expect(await service.status()).toMatchObject({ connected: false });
  expect(await store.list()).toHaveLength(1);
  service.stop();
});

it('读取失败或默认日历更换时保留原快照及同步时间', async () => {
  const { service, ports, files } = fixture();
  await service.connect();
  const before = [...files];
  ports.readCalendar = async () => {
    throw new Error('unavailable');
  };
  await expect(service.synchronize()).rejects.toThrow();
  expect([...files]).toEqual(before);
  ports.readCalendar = async () => ({ account: 'local:other', meetings: [] });
  await expect(service.synchronize()).rejects.toThrow();
  expect([...files]).toEqual(before);
});
it.each(['disconnect', 'stop', 'disable'] as const)(
  '在途读取时 %s，迟到快照不得落库',
  async (action) => {
    const { service, ports, files } = fixture();
    await service.connect();
    const before = [...files].filter(([key]) => key.endsWith('items.json'));
    let finish!: () => void;
    let signal: AbortSignal | undefined;
    ports.readCalendar = async (_from, _to, current) => {
      signal = current;
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return { account: 'local:calendar', meetings: [] };
    };
    const pending = service.synchronize();
    const rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    let disconnected: Promise<void> | undefined;
    if (action === 'disconnect') {
      disconnected = service.disconnect();
    }
    if (action === 'stop') {
      service.stop();
    }
    if (action === 'disable') {
      ports.enabled = async () => false;
    }
    finish();
    await rejected;
    await disconnected;
    expect([...files].filter(([key]) => key.endsWith('items.json'))).toEqual(before);
    if (action !== 'disable') {
      expect(signal?.aborted).toBe(true);
    }
  },
);
it('首次连接失败不保存连接，旧云端状态不触发本地读取', async () => {
  vi.useFakeTimers();
  const { service, ports, files, readCalendar } = fixture();
  files.set(
    userDataDocKey('owner', 'calendar', 'outlook-sync.json'),
    JSON.stringify({ account: 'cloud', lastSync: null }),
  );
  service.start();
  await vi.advanceTimersByTimeAsync(300000);
  expect(readCalendar).not.toHaveBeenCalled();
  ports.readCalendar = async () => {
    throw new Error('unavailable');
  };
  await expect(service.connect()).rejects.toThrow();
  expect(await service.status()).toMatchObject({ connected: false, lastSync: null });
  service.stop();
});

it('排队等待事项写入时停用，拒绝提交排队同步快照', async () => {
  const { service, ports, store, files, readCalendar } = fixture();
  await service.connect();
  const write = ports.docs.write;
  let release!: () => void;
  ports.docs.write = async (key, value) => {
    if (key.endsWith('items.json')) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    await write(key, value);
  };
  const manual = store.save({ title: '人工安排', date: '2026-10-29' });
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  const pending = service.synchronize();
  const rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(readCalendar).toHaveBeenCalledTimes(2));
  ports.enabled = async () => false;
  ports.docs.write = write;
  release();
  await manual;
  const before = files.get(userDataDocKey('owner', 'calendar', 'items.json'));
  await rejected;
  expect(files.get(userDataDocKey('owner', 'calendar', 'items.json'))).toBe(before);
});
