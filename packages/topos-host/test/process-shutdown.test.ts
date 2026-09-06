import { stopAfterStartup } from '@/process-shutdown.js';
import { describe, expect, it, vi } from 'vitest';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('启动期间的关停请求', () => {
  it('收到信号时启动尚未结束，先记住请求，就绪后正常清理再退出', async () => {
    const started = deferred<{ stop: () => Promise<void> }>();
    const stopped = deferred<void>();
    const stop = vi.fn(() => stopped.promise);
    const exit = vi.fn();
    const request = stopAfterStartup(started.promise, { report: vi.fn(), exit });
    request('SIGTERM');
    request('SIGINT');
    expect(stop).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    started.resolve({ stop });
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(exit).not.toHaveBeenCalled();
    stopped.resolve();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
    request('stdin');
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('没有退出请求时不会因为启动完成而自行停止', async () => {
    const stop = vi.fn(async () => undefined);
    const started = Promise.resolve({ stop });
    const exit = vi.fn();
    stopAfterStartup(started, { report: vi.fn(), exit });
    await started;
    expect(stop).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it('清理失败也报告错误并结束进程，不产生未处理拒绝', async () => {
    const failure = new Error('关停失败');
    const report = vi.fn();
    const exit = vi.fn();
    const request = stopAfterStartup(
      Promise.resolve({
        stop: async () => {
          throw failure;
        },
      }),
      { report, exit },
    );
    request('SIGTERM');
    await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
    expect(report.mock.calls.some(([entry]) => entry.includes(failure.message))).toBe(true);
  });
});
