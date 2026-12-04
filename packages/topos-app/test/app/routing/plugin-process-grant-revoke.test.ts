import { expect, it, vi } from 'vitest';
import { performRequest } from '@/app/routing/plugin-surface-request.js';

const surface = { pluginId: '@fixture/process-owner', lifecycle: 'runtime' } as Parameters<
  typeof performRequest
>[1];
const platform = {} as Parameters<typeof performRequest>[3];
const channel = {} as Parameters<typeof performRequest>[5];

it('撤销进程授权：插件身份取自承载的界面，只转交请求与程序标识', async () => {
  const call = vi.fn(async () => ({ revoked: true }));
  const bridge = { call } as unknown as Parameters<typeof performRequest>[0];
  const requests = [{ requestId: 'check', executableId: 'worker' }];

  await expect(
    performRequest(
      bridge,
      surface,
      'surface-token',
      platform,
      { capability: 'process-grants.revoke', input: { requests } },
      channel,
    ),
  ).resolves.toEqual({ revoked: true });
  expect(call).toHaveBeenCalledWith('plugin.process-grants.revoke', {
    pluginId: surface.pluginId,
    requests,
  });
});

it('自报插件身份或多带字段的撤销请求不转交', async () => {
  const call = vi.fn();
  const bridge = { call } as unknown as Parameters<typeof performRequest>[0];

  for (const input of [
    { requests: [{ requestId: 'check', executableId: 'worker' }], pluginId: '@fixture/other' },
    { requests: [{ requestId: 'check', executableId: 'worker', pluginId: '@fixture/other' }] },
    { requests: [] },
  ]) {
    await expect(
      performRequest(
        bridge,
        surface,
        'surface-token',
        platform,
        { capability: 'process-grants.revoke', input },
        channel,
      ),
    ).rejects.toThrow();
  }
  expect(call).not.toHaveBeenCalled();
});
