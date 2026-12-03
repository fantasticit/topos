import { describe, expect, it } from 'vitest';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { fakeLauncher } from '@test/kernel/support/fake-driver.js';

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
    expect(registry.acquire('u', create)).toBe(first.kernel);
    expect(registry.acquire('u', create)).toBe(first.kernel);
    await registry.closeUser('u');
    expect(first.launcher.browser.closeCalls).toBe(1);
    expect(registry.acquire('u', create)).toBe(second.kernel);
    await registry.closeUser('nobody');
    expect(second.launcher.browser.closeCalls).toBe(0);
  });

  it('会话结束时关掉它在各内核里的标签页，别的会话与浏览器不受影响', async () => {
    const registry = createKernelRegistry();
    const one = await runningKernel();
    const two = await runningKernel();
    registry.acquire('user-one', () => one.kernel);
    registry.acquire('user-two', () => two.kernel);
    await two.kernel.open('s2', 'http://127.0.0.1:8001/b');
    await registry.endSession('s1');
    expect(await one.kernel.list('s1')).toEqual([]);
    expect(await two.kernel.list('s1')).toEqual([]);
    expect(await two.kernel.list('s2')).toHaveLength(1);
    expect(one.launcher.browser.closeCalls).toBe(0);
    expect(two.launcher.browser.closeCalls).toBe(0);
  });
});
