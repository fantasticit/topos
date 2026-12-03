import { describe, expect, it } from 'vitest';
import { createBrowserDetector } from '@/detect.js';

describe('本机浏览器状态', () => {
  const facts = () => ({
    platform: 'linux',
    env: {},
    homedir: '/home/someone',
    isExecutable: (file: string) => file === '/usr/bin/chromium',
  });

  it('读状态不触发启动检测；重新检测后记住结果，起不来的程序判不可用', async () => {
    let probes = 0;
    let ok = true;
    const detector = createBrowserDetector({
      facts,
      probe: async () => {
        probes += 1;
        return ok ? { ok: true, version: '9.9' } : { ok: false };
      },
    });
    expect(await detector.status('')).toEqual({
      available: true,
      name: 'Chromium',
      executable: '/usr/bin/chromium',
      source: 'standard',
    });
    expect(probes).toBe(0);
    expect(await detector.status('', true)).toMatchObject({ available: true, version: '9.9' });
    expect(await detector.status('')).toMatchObject({ version: '9.9' });
    expect(probes).toBe(1);
    ok = false;
    expect(await detector.status('', true)).toEqual({ available: false, reason: 'cannot-run' });
    expect(await detector.status('')).toEqual({ available: false, reason: 'cannot-run' });
    expect(await detector.status('/opt/missing')).toEqual({
      available: false,
      reason: 'configured-invalid',
    });
  });
});
