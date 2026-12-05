/**
 * 接管相关的两件内核能力：把某个会话的标签页带到前台（`reveal`），以及接管等待期间算作在途、
 * 不做空闲回收（`hold`）。内核是真的，浏览器驱动与时钟是假的。
 */
import { describe, expect, it } from 'vitest';
import { BrowserKernelError } from '@/kernel/errors.js';
import { IDLE_RECYCLE_MS } from '@/kernel/idle-recycle.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { deferred, fakeLauncher, manualTimers } from '@test/kernel/support/fake-driver.js';

const A = 'http://127.0.0.1:8001/a';

function setup() {
  const launcher = fakeLauncher();
  const timers = manualTimers();
  const kernel = createBrowserKernel({ launch: launcher.launch, pollMs: 1, timers });
  return { launcher, timers, kernel };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof BrowserKernelError ? error.code : `unexpected: ${String(error)}`;
  }
  return 'no-error';
}

describe('把标签页带到前台', () => {
  it('带到前台的是该会话的那个标签页', async () => {
    const { launcher, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    await kernel.open('s1', A);

    await kernel.reveal('s1', tab.id);

    const [first, second] = launcher.browser.pages;
    expect(first?.calls).toContain('bringToFront');
    expect(second?.calls).not.toContain('bringToFront');
  });

  it('不属于该会话的标签页按不存在处理，页面不动', async () => {
    const { launcher, kernel } = setup();
    const { tab } = await kernel.open('s1', A);

    expect(await codeOf(kernel.reveal('s2', tab.id))).toBe('BROWSER_TAB_NOT_FOUND');
    expect(launcher.browser.pages[0]?.calls).not.toContain('bringToFront');
  });

  it('浏览器没在运行时不启动它，按标签页不存在处理', async () => {
    const { launcher, kernel } = setup();

    expect(await codeOf(kernel.reveal('s1', 't1'))).toBe('BROWSER_TAB_NOT_FOUND');
    expect(launcher.launches).toBe(0);
  });

  it('带不到前台时报 BROWSER_OPEN_FAILED', async () => {
    const { launcher, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    launcher.browser.pages[0]!.bringFailure = new Error('window gone');

    expect(await codeOf(kernel.reveal('s1', tab.id))).toBe('BROWSER_OPEN_FAILED');
  });

  it('不排在会话队列里：该会话有调用在途时也立刻带到前台', async () => {
    const { launcher, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    const page = launcher.browser.pages[0]!;
    const gate = deferred();
    page.gotoGate = gate.promise;
    const navigating = kernel.navigate('s1', tab.id, `${A}?next`);

    await kernel.reveal('s1', tab.id);
    expect(page.calls).toContain('bringToFront');

    gate.release();
    await navigating;
  });
});

describe('接管等待期间不做空闲回收', () => {
  it('hold 期间满时限不关浏览器；结束后重新起算', async () => {
    const { timers, kernel } = setup();
    await kernel.open('s1', A);
    const waiting = deferred();
    const held = kernel.hold(() => waiting.promise);

    timers.advance(IDLE_RECYCLE_MS * 2);
    expect(kernel.isRunning()).toBe(true);

    waiting.release();
    await held;
    timers.advance(IDLE_RECYCLE_MS - 1);
    expect(kernel.isRunning()).toBe(true);
    timers.advance(1);
    expect(kernel.isRunning()).toBe(false);
  });
});
