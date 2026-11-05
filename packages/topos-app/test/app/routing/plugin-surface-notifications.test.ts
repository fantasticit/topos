import { afterEach, expect, it, vi } from 'vitest';
import { performRequest } from '@/app/routing/plugin-surface-request.js';

type Args = Parameters<typeof performRequest>;
const surface = { pluginId: '@fixture/owner', lifecycle: 'runtime' } as Args[1];
function request(
  enabled: boolean,
  capability = 'notification.deliver',
  input: Record<string, unknown> = { title: '提醒', body: '待处理' },
) {
  return performRequest(
    { call: vi.fn() } as unknown as Args[0],
    surface,
    'session',
    { clientNotifications: enabled },
    { capability, input },
    {} as Args[5],
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
});

it('关闭通知时不调用系统，也不触发权限请求', async () => {
  const invoke = vi.fn();
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  await expect(request(false)).resolves.toEqual({ status: 'disabled' });
  await expect(request(false, 'notification.requestPermission', {})).resolves.toEqual({
    status: 'disabled',
  });
  expect(invoke).not.toHaveBeenCalled();
});

it('开启后通过已有桌面通道投递，使用同一权限入口', async () => {
  const invoke = vi.fn(async (command: string) =>
    command === 'plugin:notification|is_permission_granted' ? true : 'granted',
  );
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  await expect(request(true)).resolves.toEqual({ status: 'delivered' });
  expect(invoke).toHaveBeenCalledWith('plugin:notification|notify', {
    options: { title: '提醒', body: '待处理' },
  });
  await expect(request(true, 'notification.requestPermission', {})).resolves.toEqual({
    status: 'granted',
  });
  expect(invoke).toHaveBeenCalledWith('request_notification_permission');
});

it('无投递能力如实返回不可用，不接受无效载荷', async () => {
  vi.stubGlobal('Notification', undefined);
  await expect(request(true)).resolves.toEqual({ status: 'unavailable' });
  await expect(request(true, 'notification.deliver', { title: '提醒' })).rejects.toThrow();
  await expect(
    request(true, 'notification.requestPermission', { enabled: true }),
  ).rejects.toThrow();
});
