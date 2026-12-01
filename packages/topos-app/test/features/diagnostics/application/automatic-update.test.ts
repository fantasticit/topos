import { afterEach, expect, it, vi } from 'vitest';
import { scheduleAutomaticUpdates } from '@/features/diagnostics/application/automatic-update.js';

afterEach(() => vi.useRealTimers());
it('启动延迟检查并在成功后六小时再次检查，停止后不再调度', async () => {
  vi.useFakeTimers();
  const invoke = vi.fn().mockResolvedValue({ phase: 'current' });
  const stop = scheduleAutomaticUpdates(invoke);
  await vi.advanceTimersByTimeAsync(9999);
  expect(invoke).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(invoke).toHaveBeenCalledWith('auto');
  await vi.advanceTimersByTimeAsync(6 * 3600_000);
  expect(invoke).toHaveBeenCalledTimes(2);
  stop();
  await vi.advanceTimersByTimeAsync(6 * 3600_000);
  expect(invoke).toHaveBeenCalledTimes(2);
});
it('失败静默指数退避，成功恢复常规间隔', async () => {
  vi.useFakeTimers();
  const invoke = vi
    .fn()
    .mockRejectedValueOnce(new Error('离线'))
    .mockResolvedValueOnce({ phase: 'failed' })
    .mockResolvedValue({ phase: 'current' });
  const stop = scheduleAutomaticUpdates(invoke);
  await vi.advanceTimersByTimeAsync(10_000);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(invoke).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(invoke).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(6 * 3600_000 - 1);
  expect(invoke).toHaveBeenCalledTimes(3);
  stop();
});
it('停止时尚未完成的请求不能重新注册定时器', async () => {
  vi.useFakeTimers();
  let resolve!: (state: unknown) => void;
  const invoke = vi.fn(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const stop = scheduleAutomaticUpdates(invoke);
  await vi.advanceTimersByTimeAsync(10_000);
  stop();
  resolve({ phase: 'current' });
  await vi.advanceTimersByTimeAsync(24 * 3600_000);
  expect(invoke).toHaveBeenCalledTimes(1);
});
