import { expect, it, vi } from 'vitest';
import { createExternalRecovery, cleanupExternalResources } from '@/runtime-lifecycle.js';

it('并发恢复共用一次，失败后可以重试，关闭后不再恢复', async () => {
  const error = new Error('RECOVERY_FAILURE');
  const recover = vi.fn().mockRejectedValueOnce(error).mockResolvedValue(undefined);
  const runtime = createExternalRecovery(recover);
  const first = runtime.ready;
  expect(runtime.ready).toBe(first);
  await expect(first).rejects.toBe(error);
  await runtime.ready;
  await runtime.ready;
  expect(recover).toHaveBeenCalledTimes(2);
  await runtime.close();
  await expect(runtime.ready).rejects.toThrow();
  expect(recover).toHaveBeenCalledTimes(2);
});

it('前面的清理失败不能跳过其余资源，保留每个异常', async () => {
  const error = new Error('FIRST');
  const second = new Error('SECOND');
  const supervisor = vi.fn(async () => undefined);
  const scopes = vi.fn(async () => {
    throw second;
  });
  const clearing = vi.fn();
  const result = cleanupExternalResources([
    async () => {
      throw error;
    },
    supervisor,
    scopes,
    clearing,
  ]);
  await expect(result).rejects.toMatchObject({ errors: [error, second] });
  expect(supervisor).toHaveBeenCalledOnce();
  expect(scopes).toHaveBeenCalledOnce();
  expect(clearing).toHaveBeenCalledOnce();
});
