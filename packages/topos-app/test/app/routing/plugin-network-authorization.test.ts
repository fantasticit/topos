import { afterEach, expect, it, vi } from 'vitest';
import { performRequest } from '@/app/routing/plugin-surface-request.js';

const surface = { pluginId: '@fixture/network-owner', lifecycle: 'runtime' } as Parameters<
  typeof performRequest
>[1];
const platform = {} as Parameters<typeof performRequest>[3];
const channel = {} as Parameters<typeof performRequest>[5];
afterEach(() => vi.restoreAllMocks());
it('取消平台确认不发送授权请求，确认后只授权当前承载的插件', async () => {
  const call = vi.fn(async () => ({ authorized: true }));
  const bridge = { call } as unknown as Parameters<typeof performRequest>[0];
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const request = { capability: 'network.authorize', input: { host: 'localhost' } };
  expect(
    await performRequest(bridge, surface, 'surface-token', platform, request, channel),
  ).toEqual({ authorized: false });
  expect(call).not.toHaveBeenCalled();
  await performRequest(bridge, surface, 'surface-token', platform, request, channel);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(call).toHaveBeenCalledWith('plugin.network.authorize', {
    pluginId: surface.pluginId,
    host: 'localhost',
    approved: true,
    surfaceSession: 'surface-token',
  });
});
it('不接受插件界面自报批准或伪造 owner', async () => {
  const call = vi.fn();
  const bridge = { call } as unknown as Parameters<typeof performRequest>[0];
  const confirm = vi.spyOn(window, 'confirm');
  await expect(
    performRequest(
      bridge,
      surface,
      'surface-token',
      platform,
      {
        capability: 'network.authorize',
        input: { host: 'localhost', approved: true, pluginId: '@fixture/other' },
      },
      channel,
    ),
  ).rejects.toThrow();
  expect(confirm).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
});
