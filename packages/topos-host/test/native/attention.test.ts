import { describe, expect, it } from 'vitest';
import { AttentionRouter } from '@/native/attention.js';
import { ProcessObservation } from '@/native/process-monitor.js';

describe('提醒出口与进程身份', () => {
  it('后台提醒走系统出口，重放不重复发声，前台错误仍有系统出口', () => {
    const router = new AttentionRouter();
    const event = { eventId: 'event-a', revision: 1, kind: 'attention' as const };
    const background = { foreground: false, notifications: true };
    expect(router.route(event, background)).toEqual({ outlet: 'system', sound: true });
    expect(router.route(event, background)).toEqual({ outlet: 'system', sound: false });
    expect(router.route(event, { foreground: true, notifications: true }).outlet).toBe('inline');
    expect(
      router.route(
        { ...event, kind: 'error', eventId: 'error-a' },
        { foreground: true, notifications: true },
      ).outlet,
    ).toBe('system');
  });
  it('不在前台又关了通知：不投递也不响，之后开通知仍会响一次', () => {
    const router = new AttentionRouter();
    const event = { eventId: 'event-b', revision: 1, kind: 'completed' as const };
    const quiet = router.route(event, { foreground: false, notifications: false });
    expect(quiet.outlet).not.toBe('system');
    expect(quiet.sound).toBe(false);
    expect(router.route(event, { foreground: false, notifications: true })).toEqual({
      outlet: 'system',
      sound: true,
    });
  });
  it('PID复用后不能调用旧句柄，首次CPU未知，真实退出后移除', async () => {
    let birth = 'birth-a';
    let stops = 0;
    let exit!: () => void;
    const exited = new Promise<{ code: number }>((resolve) => {
      exit = () => resolve({ code: 0 });
    });
    const monitor = new ProcessObservation(
      async () => [{ pid: 100, ppid: 1, startIdentity: 'same-second', rssBytes: 1024, cpuMs: 0 }],
      Date.now,
      async () => birth,
    );
    monitor.available = true;
    await monitor.register(
      {
        exited,
        write: async () => {},
        end() {},
        stop: async () => {
          stops++;
          exit();
        },
      },
      100,
      { kind: 'run', id: 'run-a' },
    );
    const sample = await monitor.read();
    expect(sample.entries[0]?.cpuPercent).toBeNull();
    birth = 'birth-b';
    await expect(
      monitor.terminate(sample.entries[0]!.opaqueRef, sample.revision),
    ).rejects.toThrow();
    expect(stops).toBe(0);
    exit();
    await exited;
    expect((await monitor.read()).entries).toHaveLength(0);
  });
});
