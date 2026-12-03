import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginLifecycleContribution,
  PluginRegistrar,
  PluginScopeContext,
} from '@topos/plugin-node-api';
import { browserKernels } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import plugin from '@/plugin.js';
import { fakeLauncher } from '@test/kernel/support/fake-driver.js';

const URL_A = 'http://127.0.0.1:8001/a';

/** 一个已经起了浏览器的内核。 */
async function runningKernel() {
  const launcher = fakeLauncher();
  const kernel = createBrowserKernel({ launch: launcher.launch });
  await kernel.open('s1', URL_A);
  return { kernel, launcher };
}

/** 激活插件，取出它登记的生命周期贡献。 */
async function activated() {
  const register = vi.fn();
  await plugin.activate({ register } as unknown as PluginRegistrar);
  const manifest = parseToposPluginManifest(await readFile('package.json', 'utf8'));
  const lifecycles = register.mock.calls.filter(([kind]) => kind === 'lifecycle');
  return { manifest, lifecycles, register };
}

function userScope(userId: string) {
  const listeners = new Set<() => void>();
  const context = {
    kind: 'user',
    scope: {
      assertActive: () => ({ id: userId }),
      onInvalidate: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  } as unknown as PluginScopeContext<'user'>;
  return { context, listeners };
}

describe('插件清单与注册', () => {
  it('清单通过平台的清单校验，缺省不启用，数据只落在自己的命名空间', async () => {
    const { manifest } = await activated();
    expect(manifest.capability).toMatchObject({ key: 'browser-automation', defaultEnabled: false });
    expect(manifest.declares.storage).toEqual([
      expect.objectContaining({ scope: 'user', dataDir: 'browser-automation' }),
    ]);
  });

  it('注册的贡献与清单声明逐项一致', async () => {
    const { manifest, lifecycles, register } = await activated();
    expect(lifecycles.map((one) => one[1])).toEqual(
      (manifest.declares.lifecycles ?? []).map((one) => (one as { id: string }).id),
    );
    expect(register.mock.calls).toHaveLength(lifecycles.length);
  });
});

describe('用户作用域与浏览器的寿命', () => {
  it('用户作用域失效时关掉该用户的浏览器，别的用户的不动', async () => {
    const { lifecycles } = await activated();
    const lifecycle = lifecycles[0]?.[2] as PluginLifecycleContribution;
    const mine = await runningKernel();
    const theirs = await runningKernel();
    browserKernels.acquire('user-one', () => mine.kernel);
    browserKernels.acquire('user-two', () => theirs.kernel);
    const { context, listeners } = userScope('user-one');
    await lifecycle.openUser?.(context);
    expect(listeners.size).toBe(1);
    listeners.forEach((listener) => listener());
    await vi.waitFor(() => expect(mine.launcher.browser.closeCalls).toBe(1));
    expect(theirs.launcher.browser.closeCalls).toBe(0);
    await browserKernels.closeUser('user-two');
  });

  it('生命周期资源关闭时同样关掉浏览器，并撤掉失效监听', async () => {
    const { lifecycles } = await activated();
    const lifecycle = lifecycles[0]?.[2] as PluginLifecycleContribution;
    const mine = await runningKernel();
    browserKernels.acquire('user-three', () => mine.kernel);
    const { context, listeners } = userScope('user-three');
    const resource = await lifecycle.openUser?.(context);
    await resource?.close();
    expect(mine.launcher.browser.closeCalls).toBe(1);
    expect(listeners.size).toBe(0);
  });
});
