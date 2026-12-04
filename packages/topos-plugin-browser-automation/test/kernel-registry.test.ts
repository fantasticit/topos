import { describe, expect, it } from 'vitest';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import type { BrowserKernel } from '@/kernel/types.js';
import { deferred, fakeLauncher } from '@test/kernel/support/fake-driver.js';

/** 一个已经起了浏览器的内核。 */
async function runningKernel() {
  const launcher = fakeLauncher();
  const kernel = createBrowserKernel({ launch: launcher.launch });
  await kernel.open('s1', 'http://127.0.0.1:8001/a');
  return { kernel, launcher };
}

describe('每个用户一份内核', () => {
  it('同一用户重复取用拿到同一个；关闭后再取另建一个', async () => {
    const registry = createKernelRegistry();
    const first = await runningKernel();
    const second = await runningKernel();
    const made = [first.kernel, second.kernel];
    const create = () => made.shift() ?? first.kernel;
    expect(await registry.acquire('u', '/a/chrome', create)).toBe(first.kernel);
    expect(await registry.acquire('u', '/a/chrome', create)).toBe(first.kernel);
    expect(first.launcher.browser.closeCalls).toBe(0);
    await registry.closeUser('u');
    expect(first.launcher.browser.closeCalls).toBe(1);
    expect(await registry.acquire('u', '/a/chrome', create)).toBe(second.kernel);
    await registry.closeUser('nobody');
    expect(second.launcher.browser.closeCalls).toBe(0);
  });

  it('浏览器程序换了：关掉该用户原来的内核，按新程序另建；别的用户不受影响', async () => {
    const registry = createKernelRegistry();
    const first = await runningKernel();
    const second = await runningKernel();
    const other = await runningKernel();
    await registry.acquire('u', '/a/chrome', () => first.kernel);
    await registry.acquire('someone-else', '/a/chrome', () => other.kernel);
    expect(await registry.acquire('u', '/b/chrome', () => second.kernel)).toBe(second.kernel);
    expect(first.launcher.browser.closeCalls).toBe(1);
    expect(second.launcher.browser.closeCalls).toBe(0);
    expect(other.launcher.browser.closeCalls).toBe(0);
    expect(await registry.acquire('u', '/b/chrome', () => first.kernel)).toBe(second.kernel);
  });

  it('换程序时原来的浏览器退出之前，谁都拿不到新内核（两个浏览器不能同用一份资料目录）', async () => {
    const registry = createKernelRegistry();
    const exiting = deferred();
    const old = { close: () => exiting.promise } as BrowserKernel;
    const next = await runningKernel();
    await registry.acquire('u', '/a/chrome', () => old);
    const handed: BrowserKernel[] = [];
    const waiting = [1, 2].map(async () => {
      handed.push(await registry.acquire('u', '/b/chrome', () => next.kernel));
    });
    // 让两次取用都跑到等待处：排空微任务队列，不靠时间。
    for (let turn = 0; turn < 20; turn += 1) {
      await Promise.resolve();
    }
    expect(handed).toEqual([]);
    exiting.release();
    await Promise.all(waiting);
    expect(handed).toEqual([next.kernel, next.kernel]);
  });

  it('会话结束时关掉它在各内核里的标签页，别的会话与浏览器不受影响', async () => {
    const registry = createKernelRegistry();
    const one = await runningKernel();
    const two = await runningKernel();
    await registry.acquire('user-one', '/a/chrome', () => one.kernel);
    await registry.acquire('user-two', '/a/chrome', () => two.kernel);
    await two.kernel.open('s2', 'http://127.0.0.1:8001/b');
    await registry.endSession('s1');
    expect(await one.kernel.list('s1')).toEqual([]);
    expect(await two.kernel.list('s1')).toEqual([]);
    expect(await two.kernel.list('s2')).toHaveLength(1);
    expect(one.launcher.browser.closeCalls).toBe(0);
    expect(two.launcher.browser.closeCalls).toBe(0);
  });
});
