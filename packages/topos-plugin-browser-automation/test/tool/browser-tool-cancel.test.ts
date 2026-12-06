/**
 * 取消一次运行时工具调用的收场：经平台的真实分发管线调用工具，内核是真的，浏览器驱动是假的。
 * 取消由运行的取消信号发出，与用户停止一轮走的是同一条路。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionSites } from '@/authority/session-sites.js';
import { createBrowserDetector } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { browserToolExtension } from '@/runtime.js';
import { deferred, fakeLauncher } from '@test/kernel/support/fake-driver.js';
import { fixedSitePolicies } from '@test/support/site-policies.js';
import { startToolHarness, tabIdOf, type ToolHarness } from '@test/support/tool-harness.js';

const SITE = 'http://127.0.0.1:8001';
const BROWSER = '/usr/bin/chromium';

const harnesses: ToolHarness[] = [];

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.cleanup();
  }
});

/** 一套假浏览器；`run()` 每次起一次新的运行，都在同一个会话里、用同一个内核。 */
function world() {
  const launcher = fakeLauncher();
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
    createKernel: ({ gate }) =>
      createBrowserKernel({
        launch: launcher.launch,
        pollMs: 1,
        ...(gate === undefined ? {} : { gate }),
      }),
  });
  const run = async () => {
    const harness = await startToolHarness({ extension, mode: 'autonomous' });
    harnesses.push(harness);
    return harness;
  };
  return { launcher, run };
}

async function openPage(harness: ToolHarness, launcher: ReturnType<typeof fakeLauncher>) {
  const tabId = tabIdOf(await harness.call({ action: 'open', url: `${SITE}/a` }));
  const page = launcher.browser.pages.at(-1);
  if (page === undefined) {
    throw new Error('no page');
  }
  return { tabId, page };
}

describe('取消信号中止时工具自己的结局', () => {
  it('等待途中取消：以失败结果返回而不是等到超时，结果里是取消的码', async () => {
    const { launcher, run } = world();
    const harness = await run();
    const { tabId, page } = await openPage(harness, launcher);
    const cancel = new AbortController();
    // 时限取上限：取消信号没有传到内核时要等满 30 秒，用例自己的时限先到。
    const waiting = harness.execute(
      { action: 'wait', tabId, text: 'never', timeoutMs: 30_000 },
      cancel.signal,
    );
    await vi.waitFor(() => expect(page.calls).toContain('text'));
    cancel.abort();
    const waited = await waiting;
    expect(waited.ok).toBe(false);
    expect(waited.output.startsWith('BROWSER_CANCELLED:')).toBe(true);

    const snapshot = await harness.call({ action: 'snapshot', tabId });
    expect(snapshot.status).toBe('ok');
  });

  it('信号已中止才轮到的动作不发到页面上', async () => {
    const { launcher, run } = world();
    const harness = await run();
    const { tabId, page } = await openPage(harness, launcher);
    await harness.call({ action: 'snapshot', tabId });
    const clicked = await harness.execute(
      { action: 'act', tabId, kind: 'click', ref: '1.e1' },
      AbortSignal.abort(),
    );
    expect(clicked.ok).toBe(false);
    expect((await harness.call({ action: 'tabs' })).status).toBe('ok');
    expect(page.calls.some((call) => call.startsWith('click'))).toBe(false);
  });
});

describe('运行被取消之后', () => {
  it('等待途中取消运行：下一次运行里同一标签页立刻可用，不必等被取消的等待跑完', async () => {
    const { launcher, run } = world();
    const first = await run();
    const { tabId, page } = await openPage(first, launcher);
    // 循环被中止时不带回工具结局，所以这里不看结局，看它有没有占着这个会话不放。
    const interrupted = first
      .call({ action: 'wait', tabId, text: 'never', timeoutMs: 30_000 })
      .catch(() => undefined);
    await vi.waitFor(() => expect(page.calls).toContain('text'));
    first.fixture.run.abort();
    await interrupted;

    const second = await run();
    const snapshot = await second.call({ action: 'snapshot', tabId });
    expect(snapshot.status).toBe('ok');
    expect(snapshot.result.output).toContain('button "ok"');
  }, 20_000);

  it('排在进行中的导航后面的动作：运行取消后不执行', async () => {
    const { launcher, run } = world();
    const first = await run();
    const { tabId, page } = await openPage(first, launcher);
    await first.call({ action: 'snapshot', tabId });
    const gate = deferred();
    page.gotoGate = gate.promise;
    // 导航以失败告终：页面没有换，编号仍然有效。
    page.gotoFailure = new Error('unreachable');
    const navigating = first
      .call({ action: 'navigate', tabId, url: `${SITE}/b` })
      .catch(() => undefined);
    await vi.waitFor(() => expect(page.calls).toContain(`goto ${SITE}/b`));
    // 导航卡住之后才发出点击，用的是这次运行自己的取消信号：它一定排在导航后面。
    const clicking = first.execute(
      { action: 'act', tabId, kind: 'click', ref: '1.e1' },
      first.fixture.run.signal,
    );
    first.fixture.run.abort();
    await navigating;
    expect((await clicking).ok).toBe(false);

    gate.release();
    // 下一次运行的调用排在它们后面：轮到它时，被取消的点击本该已经执行过了。
    const second = await run();
    expect((await second.call({ action: 'tabs' })).status).toBe('ok');
    expect(page.calls.some((call) => call.startsWith('click'))).toBe(false);
  });
});
