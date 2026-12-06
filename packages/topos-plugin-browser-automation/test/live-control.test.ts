/**
 * 实时画面页签（U30）的 control：画面取自调用方那个用户的内核里、该会话最近在用的那个标签页
 * （与工具同一个浏览器）；暂停把它带到前台并让该会话的调用等待，交还后放行。内核是真的，驱动是假的。
 */
import { describe, expect, it } from 'vitest';
import type { DocStore } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { createLivePause } from '@/authority/live-pause.js';
import { createSessionSites } from '@/authority/session-sites.js';
import { createBrowserDetector } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { createLiveControl } from '@/live-control.js';
import { LIVE_FRAME, LIVE_PAUSE, LIVE_RESUME } from '@/live-methods.js';
import { fakeLauncher } from '@test/kernel/support/fake-driver.js';

const BROWSER = '/usr/bin/chromium';
const A = 'http://127.0.0.1:8001/a';
const B = 'http://127.0.0.1:8002/b';

function harness() {
  const launcher = fakeLauncher();
  const sites = createSessionSites();
  const pause = createLivePause();
  const kernels = createKernelRegistry();
  const kernel = createBrowserKernel({ launch: launcher.launch, pollMs: 1 });
  const control = createLiveControl({
    detector: createBrowserDetector({
      facts: () => ({
        platform: 'linux',
        env: {},
        homedir: '/home/someone',
        isExecutable: (file) => file === BROWSER,
      }),
    }),
    kernels,
    sites,
    pause,
    createKernel: () => kernel,
  });
  const context = {
    userId: 'u1',
    runtime: {
      layout: { user: (id: string) => ({ dataDir: (name: string) => `/data/${id}/${name}` }) },
      storage: { createDocStore: () => ({ read: async () => null }) as unknown as DocStore },
    },
  } as unknown as PluginControlContext;
  const call = (method: string, sessionId: string) =>
    control.handle(context, method, { sessionId }) as Promise<Record<string, unknown>>;
  /** 像工具那样开一个标签页并记下它。 */
  const open = async (sessionId: string, url: string) => {
    const opened = await kernel.open(sessionId, url);
    sites.observe(sessionId, opened.tab);
    return opened.tab.id;
  };
  return { launcher, kernel, sites, pause, call, open };
}

describe('实时画面', () => {
  it('会话没有用过浏览器：空闲，不启动浏览器', async () => {
    const { launcher, call } = harness();
    expect(await call(LIVE_FRAME, 's1')).toEqual({ state: 'idle' });
    expect(launcher.launches).toBe(0);
  });

  it('画面是该会话最近在用的那个标签页：地址与截图都取自它', async () => {
    const { launcher, call, open } = harness();
    await open('s1', A);
    await open('s1', B);
    await open('s2', A);
    const second = launcher.browser.pages[1]!;
    second.screenshotBytes = Uint8Array.of(9, 8, 7);

    const frame = await call(LIVE_FRAME, 's1');

    expect(frame).toEqual({
      state: 'operating',
      url: B,
      image: Buffer.from([9, 8, 7]).toString('base64'),
    });
    expect(launcher.browser.pages[0]!.calls).not.toContain('screenshot');
    expect(launcher.browser.pages[2]!.calls).not.toContain('screenshot');
  });

  it('智能体回到先前的标签页上操作：画面跟着换回那一个', async () => {
    const { kernel, sites, call, open } = harness();
    const first = await open('s1', A);
    await open('s1', B);
    const back = await kernel.snapshot('s1', first);
    sites.observe('s1', back.tab);
    expect(await call(LIVE_FRAME, 's1')).toMatchObject({ url: A });
  });

  it('浏览器已退出（标签页随之作废）：空闲，不重新启动', async () => {
    const { launcher, kernel, call, open } = harness();
    await open('s1', A);
    await kernel.close();
    expect(await call(LIVE_FRAME, 's1')).toEqual({ state: 'idle' });
    expect(launcher.launches).toBe(1);
  });

  it('暂停：把那个标签页带到前台、该会话进入暂停；交还后恢复', async () => {
    const { launcher, pause, call, open } = harness();
    await open('s1', A);

    expect(await call(LIVE_PAUSE, 's1')).toEqual({ paused: true });
    expect(launcher.browser.pages[0]!.calls).toContain('bringToFront');
    expect(pause.isPaused('s1')).toBe(true);
    expect(pause.isPaused('s2')).toBe(false);
    expect(await call(LIVE_FRAME, 's1')).toMatchObject({ state: 'paused', url: A });

    await call(LIVE_RESUME, 's1');
    expect(pause.isPaused('s1')).toBe(false);
    expect(await call(LIVE_FRAME, 's1')).toMatchObject({ state: 'operating' });
  });

  it('没有在用的标签页时不暂停', async () => {
    const { pause, call } = harness();
    expect(await call(LIVE_PAUSE, 's1')).toEqual({ paused: false });
    expect(pause.isPaused('s1')).toBe(false);
  });
});
