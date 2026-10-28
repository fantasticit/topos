import { afterEach, expect, it, vi } from 'vitest';
import { createSurfaceSessionToken } from '@/app/routing/plugin-surface-token.js';

afterEach(() => vi.restoreAllMocks());
const initial = {
  path: '/plugin-surface/old/dist/index.html',
  nonce: 'n',
  sessionToken: 'old',
  generation: 1,
  execution: 'isolated' as const,
  expiresAt: 300000,
};
const target = { pluginId: '@fixture/owner', surfaceId: 'fixture-page' };
it('凭证过期前复用，到期后并发请求共用重新签发的凭证', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
  const call = vi.fn().mockResolvedValue({ ...initial, sessionToken: 'new', expiresAt: 600000 });
  const token = createSurfaceSessionToken({ call }, target, initial);
  expect(await token()).toBe('old');
  expect(call).not.toHaveBeenCalled();
  clock.mockReturnValue(300001);
  expect(await Promise.all([token(), token()])).toEqual(['new', 'new']);
  expect(call).toHaveBeenCalledTimes(1);
  expect(call).toHaveBeenCalledWith('plugin.surface.open', target);
  expect(await token()).toBe('new');
});
it('重新签发失败不返回旧凭证，下次调用可以恢复', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(300001);
  const call = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ...initial, sessionToken: 'new', expiresAt: 600000 });
  const token = createSurfaceSessionToken({ call }, target, initial);
  await expect(token()).rejects.toThrow('offline');
  expect(await token()).toBe('new');
});
it('签发响应无效时拒绝执行', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(300001);
  const token = createSurfaceSessionToken({ call: vi.fn().mockResolvedValue({}) }, target, initial);
  await expect(token()).rejects.toThrow();
});
