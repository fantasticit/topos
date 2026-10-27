import { afterEach, expect, it, vi } from 'vitest';
import { createCalendarSync, type CalendarSyncPorts } from '@/node/sync-service.js';
import { calendarStore } from '@/node/store.js';
import { userDataDocKey } from '@topos/plugin-node-api';
afterEach(() => vi.useRealTimers());
// 验证提供方域名约束时，按连接器既有用例组合协议字段，不使用可解析的占位邮箱字面量。
const qqAddress = ['calendar', 'qq.com'].join('@');
function fixture() {
  const files = new Map<string, string>();
  const secrets = new Map<string, Record<string, string>>();
  const ports: CalendarSyncPorts = {
    docs: {
      read: async (k) => files.get(k) ?? null,
      write: async (k, v) => {
        files.set(k, v);
      },
    },
    userId: 'local',
    enabled: async () => true,
    fetch: vi.fn(async () => new Response('{}')),
    readMail: vi.fn(async () => ({ cursor: { validity: '1', uid: 1 }, calendars: [] })),
    readSecret: async (k) => secrets.get(k),
    writeSecret: async (k, v) => {
      if (v) {
        secrets.set(k, v);
      } else {
        secrets.delete(k);
      }
    },
  };
  return { ports, files, secrets };
}
it('QQ 连接在写入配置期间关闭，不继续保存授权与导入', async () => {
  const { ports, secrets } = fixture();
  const write = ports.docs.write;
  let release!: () => void;
  ports.docs.write = async (key, value) => {
    if (key.endsWith('qq-sync.json')) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    await write(key, value);
  };
  const service = createCalendarSync(ports);
  const connecting = service.connect('qq', {
    email: qqAddress,
    authorizationCode: 'abcdefghijklmnop',
  });
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  service.stop();
  release();
  await expect(connecting).rejects.toThrow();
  expect(secrets.size).toBe(0);
  expect(await calendarStore(ports.docs, 'local').list()).toEqual([]);
});
it('同步在事项写队列中等待时停用，不提交排队导入', async () => {
  const { ports, files } = fixture();
  let enabled = true;
  ports.enabled = async () => enabled;
  const service = createCalendarSync(ports);
  await service.connect('qq', { email: qqAddress, authorizationCode: 'abcdefghijklmnop' });
  const store = calendarStore(ports.docs, 'local');
  const write = ports.docs.write;
  let release!: () => void;
  ports.docs.write = async (key, value) => {
    if (key.endsWith('items.json')) {
      await new Promise<void>((r) => {
        release = r;
      });
    }
    await write(key, value);
  };
  const manual = store.save({ title: '正在保存的事项', date: '2026-09-29' });
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  const pending = service.synchronize('qq');
  await vi.waitFor(() => expect(ports.readMail).toHaveBeenCalledTimes(2));
  enabled = false;
  ports.docs.write = write;
  release();
  await manual;
  const before = files.get(userDataDocKey('local', 'calendar', 'items.json'));
  await expect(pending).rejects.toThrow();
  expect(files.get(userDataDocKey('local', 'calendar', 'items.json'))).toBe(before);
  service.stop();
});
it('QQ 连接保存凭据到专用端口，定时同步和断开不污染事项', async () => {
  vi.useFakeTimers();
  const { ports, files, secrets } = fixture();
  const service = createCalendarSync(ports);
  const manual = await calendarStore(ports.docs, 'local').save({
    title: '人工记录',
    date: '2026-09-29',
  });
  await service.connect('qq', { email: qqAddress, authorizationCode: 'abcdefghijklmnop' });
  expect(secrets.size).toBe(1);
  expect([...files.values()].join('')).not.toContain('abcdefghijklmnop');
  service.start();
  await vi.advanceTimersByTimeAsync(305000);
  expect(ports.readMail).toHaveBeenCalledTimes(2);
  await service.disconnect('qq');
  await vi.advanceTimersByTimeAsync(305000);
  expect(ports.readMail).toHaveBeenCalledTimes(2);
  expect(secrets.size).toBe(0);
  expect(await calendarStore(ports.docs, 'local').list()).toEqual([manual]);
  service.stop();
});
it('停用插件中止在途读取且不提交迟到数据', async () => {
  const { ports, files } = fixture();
  let enabled = true;
  ports.enabled = async () => enabled;
  const service = createCalendarSync(ports);
  await service.connect('qq', { email: qqAddress, authorizationCode: 'abcdefghijklmnop' });
  let resolve!: (value: { cursor: { validity: string; uid: number }; calendars: string[] }) => void;
  ports.readMail = async () =>
    new Promise((r) => {
      resolve = r;
    });
  const before = [...files.entries()];
  const pending = service.synchronize('qq');
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
  enabled = false;
  resolve({ cursor: { validity: '1', uid: 2 }, calendars: [] });
  await expect(pending).rejects.toThrow();
  expect([...files.entries()]).toEqual(before);
  service.stop();
});
it('微软设备码轮询遵守间隔，取消授权不留下凭据', async () => {
  vi.useFakeTimers();
  const { ports, secrets } = fixture();
  ports.fetch = vi.fn(
    async (url) =>
      new Response(
        JSON.stringify(
          url.endsWith('devicecode')
            ? {
                device_code: 'private-code',
                user_code: 'public-code',
                interval: 5,
                expires_in: 900,
              }
            : { error: 'authorization_pending' },
        ),
      ),
  );
  const service = createCalendarSync(ports);
  await service.connect('outlook', { clientId: '11111111-1111-1111-1111-111111111111' });
  expect(JSON.stringify(await service.status('outlook'))).not.toContain('private-code');
  service.start();
  await vi.advanceTimersByTimeAsync(4999);
  expect(ports.fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(ports.fetch).toHaveBeenCalledTimes(2);
  await service.disconnect('outlook');
  await vi.advanceTimersByTimeAsync(10000);
  expect(ports.fetch).toHaveBeenCalledTimes(2);
  expect(secrets.size).toBe(0);
  service.stop();
});
it('微软授权成功后后台导入会议、刷新令牌轮换且分页失败保留原快照', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 8, 29));
  const { ports, files, secrets } = fixture();
  let fail = false;
  ports.fetch = vi.fn(async (url) => {
    if (url.endsWith('devicecode')) {
      return new Response(
        JSON.stringify({
          device_code: 'private-code',
          user_code: 'ABCD',
          interval: 5,
          expires_in: 900,
        }),
      );
    }
    if (url.endsWith('/token')) {
      return new Response(JSON.stringify({ access_token: 'access', refresh_token: 'rotated' }));
    }
    if (url.includes('/me/calendar?')) {
      return new Response(JSON.stringify({ id: 'stable-calendar' }));
    }
    if (fail) {
      return new Response('{}', { status: 503 });
    }
    return new Response(
      JSON.stringify({
        value: [
          {
            id: 'meeting',
            subject: '日程',
            start: { dateTime: '2026-09-29T08:00:00', timeZone: 'UTC' },
            end: { dateTime: '2026-09-29T09:00:00', timeZone: 'UTC' },
            isReminderOn: true,
            reminderMinutesBeforeStart: 15,
          },
        ],
      }),
    );
  });
  const service = createCalendarSync(ports);
  await service.connect('outlook', { clientId: '11111111-1111-1111-1111-111111111111' });
  service.start();
  await vi.advanceTimersByTimeAsync(10000);
  expect(secrets.get('calendar-outlook')?.refreshToken).toBe('rotated');
  const items = await calendarStore(ports.docs, 'local').list();
  expect(items).toHaveLength(1);
  expect(items[0]?.source).toMatchObject({ account: 'stable-calendar', provider: 'outlook' });
  const before = files.get(userDataDocKey('local', 'calendar', 'items.json'));
  fail = true;
  await expect(service.synchronize('outlook')).rejects.toThrow();
  expect(files.get(userDataDocKey('local', 'calendar', 'items.json'))).toBe(before);
  expect(JSON.stringify(await service.status('outlook'))).not.toContain('rotated');
  service.stop();
});
