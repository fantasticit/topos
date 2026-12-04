import { describe, expect, it } from 'vitest';
import { memoryDocStore } from '@topos/core/testing';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { BROWSER_NOT_FOUND, BROWSER_PATH_INVALID } from '@/copy.js';
import { createBrowserDetector } from '@/detect.js';
import { createReadinessControl, READINESS_METHOD } from '@/readiness.js';

const BROWSER = '/usr/bin/chromium';

function setup(installed: boolean, canRun = true) {
  const docs = memoryDocStore();
  const asked: string[] = [];
  const detector = createBrowserDetector({
    facts: () => ({
      platform: 'linux',
      env: {},
      homedir: '/home/someone',
      isExecutable: (file) => installed && file === BROWSER,
    }),
    probe: async () => (canRun ? { ok: true, version: '1.2' } : { ok: false }),
  });
  const context = {
    userId: 'user-one',
    runtime: {
      layout: {
        user: (userId: string) => ({
          dataDir: (name: string) => {
            asked.push(`${userId}/${name}`);
            return `/data/${userId}/${name}`;
          },
        }),
      },
      storage: { createDocStore: () => docs },
    },
  } as unknown as PluginControlContext;
  const control = createReadinessControl(detector);
  return {
    docs,
    asked,
    detector,
    answer: () => control.handle(context, READINESS_METHOD, {}),
    control,
  };
}

describe('就绪自报', () => {
  it('找到浏览器即就绪；设置读自当前用户在本插件命名空间下的数据', async () => {
    const { answer, asked } = setup(true);
    expect(await answer()).toEqual({ ready: true });
    expect(asked).toEqual(['user-one/browser-automation']);
  });

  it('没找到浏览器、配置的路径不可用，各给一句说明', async () => {
    const missing = setup(false);
    expect(await missing.answer()).toEqual({ ready: false, needsConfig: BROWSER_NOT_FOUND });

    const configured = setup(true);
    await configured.docs.write(
      'settings.json',
      JSON.stringify({ revision: 1, executable: '/opt/missing/browser' }),
    );
    expect(await configured.answer()).toEqual({ ready: false, needsConfig: BROWSER_PATH_INVALID });
  });

  it('检测过确认起不来的浏览器不算就绪', async () => {
    const { answer, detector } = setup(true, false);
    await detector.status('', true);
    expect(await answer()).toMatchObject({ ready: false });
  });

  it('拿不到运行时或用户时抛错，不答一个假的就绪', async () => {
    const { control } = setup(true);
    await expect(
      control.handle({ home: '/home' } as PluginControlContext, READINESS_METHOD, {}),
    ).rejects.toThrow();
  });
});
