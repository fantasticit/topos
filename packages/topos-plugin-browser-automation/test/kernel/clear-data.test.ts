/**
 * 清除浏览数据（内核层）：先正常关闭浏览器并等它退出，再清空资料；清除不是终态，之后的
 * 调用重新启动浏览器。清除期间到来的调用排在清除之后，不与清空资料并发。
 * 内核是真的，浏览器驱动、时钟与「清空资料」这一步是假的。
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
  /** 按发生先后记下：每次启动、每次清空资料的开始与结束。 */
  const events: string[] = [];
  const wipe = {
    calls: 0,
    gate: undefined as Promise<void> | undefined,
    failure: undefined as Error | undefined,
  };
  const kernel = createBrowserKernel({
    launch: async () => {
      events.push('launch');
      return launcher.launch();
    },
    timers,
    wipeProfile: async () => {
      wipe.calls += 1;
      events.push('wipe:start');
      await wipe.gate;
      if (wipe.failure !== undefined) {
        throw wipe.failure;
      }
      events.push('wipe:end');
    },
  });
  return { launcher, timers, kernel, wipe, events };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof BrowserKernelError ? error.code : `unexpected: ${String(error)}`;
  }
  return 'no-error';
}

/** 让已经能跑的异步步骤都跑到各自的等待处：排空微任务队列，不靠时间。 */
async function drain() {
  for (let turn = 0; turn < 50; turn += 1) {
    await Promise.resolve();
  }
}

describe('清除浏览数据', () => {
  it('浏览器在运行：等它关闭并退出之后才清空资料', async () => {
    const { launcher, kernel, wipe } = setup();
    await kernel.open('s1', A);
    const exiting = deferred();
    launcher.browser.closeGate = exiting.promise;

    const clearing = kernel.clearData();
    await drain();
    expect(launcher.browser.closeCalls).toBe(1);
    expect(kernel.isRunning()).toBe(false);
    expect(wipe.calls).toBe(0);

    exiting.release();
    await clearing;
    expect(wipe.calls).toBe(1);
  });

  it('浏览器没在运行：直接清空，不为此启动浏览器', async () => {
    const { launcher, kernel, wipe } = setup();
    await kernel.clearData();
    expect(wipe.calls).toBe(1);
    expect(launcher.launches).toBe(0);
  });

  it('清除后各会话原来的标签页按不存在处理；下一次打开重新启动浏览器', async () => {
    const { launcher, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    await kernel.open('s2', A);
    await kernel.clearData();
    expect(await codeOf(kernel.snapshot('s1', tab.id))).toBe('BROWSER_TAB_NOT_FOUND');
    expect(await kernel.list('s2')).toEqual([]);
    expect(launcher.launches).toBe(1);

    const reopened = await kernel.open('s1', A);
    expect(launcher.launches).toBe(2);
    expect(kernel.isRunning()).toBe(true);
    expect((await kernel.list('s1')).map((one) => one.id)).toEqual([reopened.tab.id]);
  });

  it('清除后「打开浏览器」照常重新启动', async () => {
    const { launcher, kernel } = setup();
    await kernel.show();
    await kernel.clearData();
    await kernel.show();
    expect(launcher.launches).toBe(2);
    expect(launcher.browser.showCalls).toBe(1);
  });

  it('清空资料途中到来的调用排在它后面：清完才启动浏览器', async () => {
    const { launcher, kernel, wipe, events } = setup();
    await kernel.open('s1', A);
    const wiping = deferred();
    wipe.gate = wiping.promise;

    const clearing = kernel.clearData();
    const opening = kernel.open('s2', A);
    const showing = kernel.show();
    await drain();
    expect(events).toEqual(['launch', 'wipe:start']);
    expect(launcher.launches).toBe(1);

    wiping.release();
    await Promise.all([clearing, opening, showing]);
    expect(events).toEqual(['launch', 'wipe:start', 'wipe:end', 'launch']);
    expect(kernel.isRunning()).toBe(true);
  });

  it('浏览器启动到一半时清除：等它起来再关掉，途中的调用用的是清除之后新起的浏览器', async () => {
    const { launcher, kernel, events } = setup();
    const launching = deferred();
    launcher.gate = launching.promise;
    const opening = kernel.open('s1', A);
    await drain();
    const clearing = kernel.clearData();
    await drain();
    expect(events).toEqual(['launch']);

    launcher.gate = undefined;
    launching.release();
    await clearing;
    const opened = await opening;
    expect(events).toEqual(['launch', 'wipe:start', 'wipe:end', 'launch']);
    const [doomed, fresh] = launcher.browsers;
    expect(doomed).toMatchObject({ closeCalls: 1, pages: [] });
    expect(fresh?.closeCalls).toBe(0);
    expect((await kernel.list('s1')).map((one) => one.id)).toEqual([opened.tab.id]);
  });

  it('空闲回收还没退完时清除：等那一份退出之后才清空资料', async () => {
    const { launcher, timers, kernel, wipe } = setup();
    await kernel.open('s1', A);
    const exiting = deferred();
    launcher.browser.closeGate = exiting.promise;
    timers.advance(IDLE_RECYCLE_MS);
    expect(launcher.browser.closeCalls).toBe(1);

    const clearing = kernel.clearData();
    await drain();
    expect(wipe.calls).toBe(0);
    exiting.release();
    await clearing;
    expect(wipe.calls).toBe(1);
    expect(launcher.browser.closeCalls).toBe(1);
  });

  it('清除时撤掉空闲回收的定时器，清除后不再对已关闭的浏览器回收', async () => {
    const { launcher, timers, kernel } = setup();
    await kernel.open('s1', A);
    expect(timers.armed).toBe(1);
    await kernel.clearData();
    expect(timers.armed).toBe(0);
    timers.advance(3 * IDLE_RECYCLE_MS);
    expect(launcher.browser.closeCalls).toBe(1);
  });

  it('清空资料失败：清除以失败告终，但内核仍可用，下一次打开重新启动', async () => {
    const { launcher, kernel, wipe } = setup();
    await kernel.open('s1', A);
    wipe.failure = new Error('EBUSY');
    await expect(kernel.clearData()).rejects.toThrow('EBUSY');

    await kernel.open('s1', A);
    expect(launcher.launches).toBe(2);
    wipe.failure = undefined;
    await kernel.clearData();
    expect(wipe.calls).toBe(2);
  });

  it('浏览器关不掉：不清空资料，清除以失败告终', async () => {
    const { launcher, kernel, wipe } = setup();
    await kernel.open('s1', A);
    launcher.browser.closeFailure = new Error('still running');
    await expect(kernel.clearData()).rejects.toThrow('still running');
    expect(wipe.calls).toBe(0);
  });

  it('内核已关闭：不清空，报内核已关闭', async () => {
    const { kernel, wipe } = setup();
    await kernel.open('s1', A);
    await kernel.close();
    expect(await codeOf(kernel.clearData())).toBe('BROWSER_CLOSED');
    expect(wipe.calls).toBe(0);
  });

  it('清除途中关闭内核：关闭等清除收场，之后不再启动', async () => {
    const { launcher, kernel, wipe, events } = setup();
    await kernel.open('s1', A);
    const wiping = deferred();
    wipe.gate = wiping.promise;
    const clearing = kernel.clearData();
    await drain();
    let closed = false;
    const closing = kernel.close().then(() => {
      closed = true;
    });
    await drain();
    expect(closed).toBe(false);

    wiping.release();
    await Promise.all([clearing, closing]);
    expect(events).toEqual(['launch', 'wipe:start', 'wipe:end']);
    expect(await codeOf(kernel.open('s1', A))).toBe('BROWSER_CLOSED');
    expect(launcher.launches).toBe(1);
  });
});
