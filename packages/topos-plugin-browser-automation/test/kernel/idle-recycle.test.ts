/**
 * 空闲回收：没有在途调用、距最后一次调用结束（或最后一次交给用户）满时限，就正常关闭浏览器；
 * 下一次调用重新启动。内核是真的，浏览器驱动与时钟是假的，时间由用例推进。
 */
import { describe, expect, it, vi } from 'vitest';
import { BrowserKernelError } from '@/kernel/errors.js';
import { IDLE_RECYCLE_MS } from '@/kernel/idle-recycle.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { deferred, fakeLauncher, manualTimers } from '@test/kernel/support/fake-driver.js';

const A = 'http://127.0.0.1:8001/a';
const B = 'http://127.0.0.1:8001/b';
const MINUTE = 60_000;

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

describe('空闲回收', () => {
  it('时限是 10 分钟', () => {
    expect(IDLE_RECYCLE_MS).toBe(10 * MINUTE);
  });

  it('最后一次调用结束满时限才关闭浏览器，差一点不关', async () => {
    const { launcher, timers, kernel } = setup();
    await kernel.open('s1', A);
    timers.advance(IDLE_RECYCLE_MS - 1);
    expect(kernel.isRunning()).toBe(true);
    timers.advance(1);
    expect(kernel.isRunning()).toBe(false);
    expect(launcher.browser.closeCalls).toBe(1);
  });

  it('每次调用结束都重新起算', async () => {
    const { timers, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    timers.advance(9 * MINUTE);
    await kernel.snapshot('s1', tab.id);
    timers.advance(9 * MINUTE);
    expect(kernel.isRunning()).toBe(true);
    timers.advance(MINUTE);
    expect(kernel.isRunning()).toBe(false);
  });

  it('回收后旧标签页按不存在处理，下一次打开重新启动浏览器', async () => {
    const { launcher, timers, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    timers.advance(IDLE_RECYCLE_MS);
    expect(await codeOf(kernel.snapshot('s1', tab.id))).toBe('BROWSER_TAB_NOT_FOUND');
    expect(await kernel.list('s1')).toEqual([]);
    expect(launcher.launches).toBe(1);

    const reopened = await kernel.open('s1', A);
    expect(launcher.launches).toBe(2);
    expect(kernel.isRunning()).toBe(true);
    expect((await kernel.list('s1')).map((one) => one.id)).toEqual([reopened.tab.id]);
  });

  it('有在途调用时不回收；它结束之后才开始计时', async () => {
    const { launcher, timers, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    const page = launcher.browser.pages[0];
    if (page === undefined) {
      throw new Error('no page');
    }
    const gate = deferred();
    page.gotoGate = gate.promise;
    timers.advance(MINUTE);
    const navigating = kernel.navigate('s1', tab.id, B);
    await vi.waitFor(() => expect(page.calls).toContain(`goto ${B}`));
    timers.advance(3 * IDLE_RECYCLE_MS);
    expect(kernel.isRunning()).toBe(true);
    expect(launcher.browser.closeCalls).toBe(0);

    gate.release();
    await navigating;
    timers.advance(IDLE_RECYCLE_MS - 1);
    expect(kernel.isRunning()).toBe(true);
    timers.advance(1);
    expect(kernel.isRunning()).toBe(false);
  });

  it('最后一次调用之后用户在页面上有输入：到点不回收，推迟到那次输入之后满时限', async () => {
    const { launcher, timers, kernel } = setup();
    await kernel.open('s1', A);
    timers.advance(4 * MINUTE);
    launcher.browser.emitUserInput();
    timers.advance(6 * MINUTE);
    expect(kernel.isRunning()).toBe(true);
    timers.advance(4 * MINUTE - 1);
    expect(kernel.isRunning()).toBe(true);
    timers.advance(1);
    expect(kernel.isRunning()).toBe(false);
    expect(launcher.browser.closeCalls).toBe(1);
  });

  it('输入接连不断就一直推迟，以最近一次为准', async () => {
    const { launcher, timers, kernel } = setup();
    await kernel.open('s1', A);
    for (let minute = 0; minute < 30; minute += 5) {
      timers.advance(5 * MINUTE);
      launcher.browser.emitUserInput();
    }
    expect(kernel.isRunning()).toBe(true);
    timers.advance(IDLE_RECYCLE_MS - 1);
    expect(kernel.isRunning()).toBe(true);
    timers.advance(1);
    expect(kernel.isRunning()).toBe(false);
  });

  it('调用进行期间的输入不算：从调用结束起满时限照常回收', async () => {
    const { launcher, timers, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    const page = launcher.browser.pages[0];
    if (page === undefined) {
      throw new Error('no page');
    }
    const gate = deferred();
    page.gotoGate = gate.promise;
    const navigating = kernel.navigate('s1', tab.id, B);
    await vi.waitFor(() => expect(page.calls).toContain(`goto ${B}`));
    timers.advance(MINUTE);
    // 驱动库自己的动作同样产生可信的输入事件，它们都落在调用期间。
    launcher.browser.emitUserInput();
    timers.advance(MINUTE);
    gate.release();
    await navigating;
    timers.advance(IDLE_RECYCLE_MS - 1);
    expect(kernel.isRunning()).toBe(true);
    timers.advance(1);
    expect(kernel.isRunning()).toBe(false);
  });

  it('有用户自己开的页面时到点不回收，顺延再查；页面关掉后的下一个时限才回收', async () => {
    const { launcher, timers, kernel } = setup();
    await kernel.open('s1', A);
    const own = launcher.browser.emitPage(undefined);
    timers.advance(3 * IDLE_RECYCLE_MS);
    expect(kernel.isRunning()).toBe(true);

    own.shut();
    timers.advance(IDLE_RECYCLE_MS);
    expect(kernel.isRunning()).toBe(false);
    expect(launcher.browser.closeCalls).toBe(1);
  });

  it('会话的页面开出的新标签页归会话，不算用户自己开的：照常回收', async () => {
    const { launcher, timers, kernel } = setup();
    await kernel.open('s1', A);
    launcher.browser.emitPage(launcher.browser.pages[0]?.id);
    timers.advance(IDLE_RECYCLE_MS);
    expect(kernel.isRunning()).toBe(false);
  });

  it('把浏览器交给用户也重新起算', async () => {
    const { timers, kernel } = setup();
    await kernel.open('s1', A);
    timers.advance(9 * MINUTE);
    await kernel.show();
    timers.advance(9 * MINUTE);
    expect(kernel.isRunning()).toBe(true);
    timers.advance(MINUTE);
    expect(kernel.isRunning()).toBe(false);
  });

  it('回收还没退完时到来的打开：等旧浏览器退出之后才启动新的', async () => {
    const { launcher, timers, kernel } = setup();
    await kernel.open('s1', A);
    const exiting = deferred();
    launcher.browser.closeGate = exiting.promise;
    timers.advance(IDLE_RECYCLE_MS);
    expect(launcher.browser.closeCalls).toBe(1);

    const opening = kernel.open('s1', A);
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
    expect(launcher.launches).toBe(1);
    exiting.release();
    await opening;
    expect(launcher.launches).toBe(2);
  });

  it('没有启动过浏览器的调用不留下定时器；关闭内核后定时器撤掉', async () => {
    const { launcher, timers, kernel } = setup();
    await kernel.list('s1');
    await kernel.endSession('s1');
    expect(timers.armed).toBe(0);

    await kernel.open('s1', A);
    expect(timers.armed).toBe(1);
    await kernel.close();
    expect(timers.armed).toBe(0);
    timers.advance(3 * IDLE_RECYCLE_MS);
    expect(launcher.browser.closeCalls).toBe(1);
  });
});
