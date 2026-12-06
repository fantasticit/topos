/**
 * 「暂停并接管」（U30）对工具的作用：暂停期间本会话的浏览器调用在执行前等待、不碰浏览器，交还后
 * 照常执行；运行被停止时不再等。经平台的真实分发管线调用，内核是真的，驱动是假的。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createLivePause } from '@/authority/live-pause.js';
import { createSessionSites } from '@/authority/session-sites.js';
import { createBrowserDetector } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { browserToolExtension } from '@/runtime.js';
import { fakeLauncher } from '@test/kernel/support/fake-driver.js';
import { fixedSitePolicies } from '@test/support/site-policies.js';
import { startToolHarness, type ToolHarness } from '@test/support/tool-harness.js';

const SITE = 'http://127.0.0.1:8001';
const BROWSER = '/usr/bin/chromium';
const SESSION = 'live-session';

const harnesses: ToolHarness[] = [];

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.cleanup();
  }
});

async function world() {
  const launcher = fakeLauncher();
  const pause = createLivePause();
  const extension = browserToolExtension({
    policies: fixedSitePolicies('every-site'),
    detector: createBrowserDetector({
      facts: () => ({
        platform: 'linux',
        env: {},
        homedir: '/home/someone',
        isExecutable: (file) => file === BROWSER,
      }),
    }),
    kernels: createKernelRegistry(),
    sites: createSessionSites(),
    pause,
    createKernel: () => createBrowserKernel({ launch: launcher.launch, pollMs: 1 }),
  });
  const harness = await startToolHarness({ extension, sessionId: SESSION });
  const other = await startToolHarness({ extension, sessionId: 'another-session' });
  harnesses.push(harness, other);
  return { launcher, pause, harness, other };
}

/** 让出若干轮事件循环，给本不该发生的执行留出机会。 */
async function settle() {
  for (let i = 0; i < 20; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

describe('暂停期间的浏览器调用', () => {
  it('暂停时等待、不开页；同时发起的别的会话照常走完；交还后照常执行', async () => {
    const { launcher, pause, harness, other } = await world();
    pause.pause(SESSION);

    let done = false;
    const live = new AbortController().signal;
    const pending = harness.execute({ action: 'open', url: `${SITE}/a` }, live).then((result) => {
      done = true;
      return result;
    });
    // 同一条管线、同一个内核：别的会话走完一整次打开，暂停的这一次仍未开页。
    const meanwhile = await other.execute({ action: 'open', url: `${SITE}/b` }, live);
    expect(meanwhile.ok).toBe(true);
    await settle();
    expect(done).toBe(false);
    expect(launcher.browser.pages).toHaveLength(1);

    pause.resume(SESSION);
    const result = await pending;
    expect(result.ok).toBe(true);
    expect(launcher.browser.pages).toHaveLength(2);
  });

  it('别的会话暂停不影响本会话', async () => {
    const { launcher, pause, harness } = await world();
    pause.pause('another-session');
    const result = await harness.execute(
      { action: 'open', url: `${SITE}/a` },
      new AbortController().signal,
    );
    expect(result.ok).toBe(true);
    expect(launcher.launches).toBe(1);
  });

  it('暂停期间运行被停止：不再等，也不碰浏览器', async () => {
    const { launcher, pause, harness } = await world();
    pause.pause(SESSION);
    const stop = new AbortController();
    const pending = harness.execute({ action: 'open', url: `${SITE}/a` }, stop.signal);
    await settle();
    stop.abort();
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(launcher.launches).toBe(0);
  });
});
