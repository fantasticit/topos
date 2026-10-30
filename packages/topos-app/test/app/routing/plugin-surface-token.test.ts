import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createSurfaceSessionLease,
  SURFACE_RENEW_LEAD_MS,
} from '@/app/routing/plugin-surface-token.js';

const session = {
  path: '/plugin-surface/old/dist/index.html',
  nonce: 'n',
  sessionToken: 'same',
  generation: 1,
  execution: 'isolated' as const,
  expiresAt: 300_000,
};
const rejection = Object.assign(new Error('rejected'), {
  data: { code: 'PLUGIN_SURFACE_RENEWAL_REJECTED', reason: 'unknown' },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('到期前续期同一枚凭证，之后按新到期时间继续续，从不重新签发', async () => {
  let expiresAt = 300_000;
  const call = vi.fn(async (method: string) => {
    expiresAt += 300_000;
    return method === 'plugin.surface.renew' ? { expiresAt } : {};
  });
  const lease = createSurfaceSessionLease({
    session,
    bridge: () => ({ call }),
    onRejected: vi.fn(),
  });
  await vi.advanceTimersByTimeAsync(300_000 - SURFACE_RENEW_LEAD_MS - 1);
  expect(call).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(call).toHaveBeenLastCalledWith('plugin.surface.renew', { sessionToken: 'same' });
  await vi.advanceTimersByTimeAsync(300_000);
  expect(call).toHaveBeenCalledTimes(2);
  expect(call.mock.calls.every(([method]) => method === 'plugin.surface.renew')).toBe(true);
  expect(await lease.token()).toBe('same');
  lease.close(undefined);
});

it('宿主拒绝续期即作废，不再续也不交出凭证', async () => {
  const call = vi.fn().mockRejectedValue(rejection);
  const onRejected = vi.fn();
  const lease = createSurfaceSessionLease({ session, bridge: () => ({ call }), onRejected });
  await vi.advanceTimersByTimeAsync(300_000 - SURFACE_RENEW_LEAD_MS);
  expect(onRejected).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(call).toHaveBeenCalledTimes(1);
  await expect(lease.token()).rejects.toThrow();
});

it('续期没送达时重试，直到真正到期才作废', async () => {
  const call = vi.fn().mockRejectedValue(new Error('通道已关闭'));
  const onRejected = vi.fn();
  createSurfaceSessionLease({ session, bridge: () => ({ call }), onRejected });
  await vi.advanceTimersByTimeAsync(300_000 - SURFACE_RENEW_LEAD_MS);
  expect(call).toHaveBeenCalledTimes(1);
  expect(onRejected).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(SURFACE_RENEW_LEAD_MS + 10_000);
  expect(call.mock.calls.length).toBeGreaterThan(1);
  expect(onRejected).toHaveBeenCalledTimes(1);
});

it('定时器迟到时 control 调用先续期再交出凭证；并发调用共用一次续期', async () => {
  const call = vi.fn().mockResolvedValue({ expiresAt: 900_000 });
  vi.setSystemTime(299_000);
  const late = createSurfaceSessionLease({
    session,
    bridge: () => ({ call }),
    onRejected: vi.fn(),
  });
  expect(await Promise.all([late.token(), late.token()])).toEqual(['same', 'same']);
  expect(call).toHaveBeenCalledTimes(1);
  late.close(undefined);
});

it('吊销后不再续期，并经桥通知宿主', async () => {
  const call = vi.fn().mockResolvedValue({ closed: true });
  const lease = createSurfaceSessionLease({
    session,
    bridge: () => ({ call }),
    onRejected: vi.fn(),
  });
  lease.close({ call });
  expect(call).toHaveBeenCalledWith('plugin.surface.close', { sessionToken: 'same' });
  await vi.advanceTimersByTimeAsync(600_000);
  expect(call).toHaveBeenCalledTimes(1);
});
