import { describe, expect, it } from 'vitest';
import { browserLaunchArgs } from '@/kernel/launch-args.js';

describe('启动参数表', () => {
  it('走私有管道、带资料目录与会话恢复、静默启动；不带自动化与测试向开关', () => {
    const args = browserLaunchArgs({ profileDir: '/data/profile' });
    expect(args).toEqual(
      expect.arrayContaining([
        '--user-data-dir=/data/profile',
        '--remote-debugging-pipe',
        '--silent-launch',
        '--restore-last-session',
      ]),
    );
    for (const banned of [
      '--enable-automation',
      '--no-sandbox',
      '--no-startup-window',
      '--test-type',
    ]) {
      expect(args).not.toContain(banned);
    }
    expect(args.some((one) => one.startsWith('--remote-debugging-port'))).toBe(false);
    expect(args.some((one) => one.startsWith('--headless'))).toBe(false);
  });

  it('无界面只多一个开关，其余参数不变', () => {
    const headed = browserLaunchArgs({ profileDir: '/p' });
    const headless = browserLaunchArgs({ profileDir: '/p', headless: true });
    expect(headless.filter((one) => !headed.includes(one))).toEqual(['--headless=new']);
    expect(headed.filter((one) => !headless.includes(one))).toEqual([]);
  });
});
