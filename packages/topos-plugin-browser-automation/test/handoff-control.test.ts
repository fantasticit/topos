/**
 * 接管卡上「打开浏览器」那个 control：把请求里那个会话的那个标签页带到前台。用的是调用方
 * 那个用户的内核；标签页必须属于请求里的会话。
 */
import { describe, expect, it } from 'vitest';
import type { DocStore } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { createBrowserDetector } from '@/detect.js';
import { createHandoffControl } from '@/handoff-control.js';
import { HANDOFF_METHODS, HANDOFF_REVEAL } from '@/handoff-methods.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import type { BrowserKernel } from '@/kernel/types.js';
import { fakeLauncher } from '@test/kernel/support/fake-driver.js';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL_A = 'http://127.0.0.1:8001/a';

function harness(installed = true) {
  const launcher = fakeLauncher();
  const kernels: BrowserKernel[] = [];
  const control = createHandoffControl({
    detector: createBrowserDetector({
      facts: () => ({
        platform: 'darwin',
        env: {},
        homedir: '/Users/someone',
        isExecutable: (file) => installed && file === CHROME,
      }),
    }),
    kernels: createKernelRegistry(),
    createKernel: () => {
      const kernel = createBrowserKernel({ launch: launcher.launch });
      kernels.push(kernel);
      return kernel;
    },
  });
  const contextOf = (userId: string) =>
    ({
      userId,
      runtime: {
        layout: { user: (id: string) => ({ dataDir: (name: string) => `/data/${id}/${name}` }) },
        storage: {
          createDocStore: () => ({ read: async () => null }) as unknown as DocStore,
        },
      },
    }) as unknown as PluginControlContext;
  const reveal = (params: Record<string, unknown>, userId = 'u1') =>
    control.handle(contextOf(userId), HANDOFF_REVEAL, params) as Promise<Record<string, unknown>>;
  return { launcher, kernels, reveal, control };
}

/** 先经 control 让该用户的内核建起来，再在会话 s1 里开一个标签页。 */
async function openedTab(setup: ReturnType<typeof harness>) {
  await setup.reveal({ sessionId: 's1', tabId: 'none' });
  const kernel = setup.kernels[0]!;
  const { tab } = await kernel.open('s1', URL_A);
  return { tabId: tab.id, page: setup.launcher.browser.pages[0]! };
}

describe('接管卡：打开浏览器', () => {
  it('清单方法只有带到前台这一个', () => {
    expect(HANDOFF_METHODS).toEqual([HANDOFF_REVEAL]);
  });

  it('请求里的会话拥有该标签页 → 带到前台，答成', async () => {
    const setup = harness();
    const { tabId, page } = await openedTab(setup);

    expect(await setup.reveal({ sessionId: 's1', tabId })).toEqual({ revealed: true });
    expect(page.calls).toContain('bringToFront');
  });

  it('标签页不属于请求里的会话 → 答不成，页面不动', async () => {
    const setup = harness();
    const { tabId, page } = await openedTab(setup);

    expect(await setup.reveal({ sessionId: 's2', tabId })).toEqual({ revealed: false });
    expect(page.calls).not.toContain('bringToFront');
  });

  it('别的用户调用 → 用的是他自己的内核，碰不到这个标签页', async () => {
    const setup = harness();
    const { tabId, page } = await openedTab(setup);

    expect(await setup.reveal({ sessionId: 's1', tabId }, 'u2')).toEqual({ revealed: false });
    expect(page.calls).not.toContain('bringToFront');
  });

  it('入参不是字符串 → 答不成', async () => {
    const setup = harness();
    await openedTab(setup);

    expect(await setup.reveal({ sessionId: 's1', tabId: 1 })).toEqual({ revealed: false });
    expect(await setup.reveal({})).toEqual({ revealed: false });
  });

  it('本机没有可用的浏览器 → 答不成，不建内核', async () => {
    const setup = harness(false);

    expect(await setup.reveal({ sessionId: 's1', tabId: 't1' })).toEqual({ revealed: false });
    expect(setup.kernels).toEqual([]);
  });
});
