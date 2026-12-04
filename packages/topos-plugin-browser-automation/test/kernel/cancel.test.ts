/**
 * 取消：调用方给的取消信号中止后，这次调用立刻以 `BROWSER_CANCELLED` 结算；还没轮到的
 * 调用不执行；内核与标签页之后照常可用。内核是真的，浏览器驱动是假的。
 */
import { describe, expect, it, vi } from 'vitest';
import { BrowserKernelError } from '@/kernel/errors.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { deferred, fakeLauncher } from '@test/kernel/support/fake-driver.js';

const A = 'http://127.0.0.1:8001/a';
const B = 'http://127.0.0.1:8001/b';

function setup() {
  const launcher = fakeLauncher();
  const kernel = createBrowserKernel({ launch: launcher.launch, pollMs: 1 });
  return { launcher, kernel };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof BrowserKernelError ? error.code : `unexpected: ${String(error)}`;
  }
  return 'no-error';
}

/** 开一个标签页，返回它与背后的假页面。 */
async function opened({ launcher, kernel }: ReturnType<typeof setup>) {
  const { tab } = await kernel.open('s1', A);
  const page = launcher.browser.pages[0];
  if (page === undefined) {
    throw new Error('no page');
  }
  return { tabId: tab.id, page };
}

describe('取消进行中的调用', () => {
  it('等待一个不会满足的条件时取消：立刻以取消结算，之后同一标签页照常取快照', async () => {
    const world = setup();
    const { tabId, page } = await opened(world);
    const cancel = new AbortController();
    // 时限取上限：不认取消的实现要等满 30 秒，用例自己的时限先到。
    const waiting = codeOf(
      world.kernel.wait('s1', tabId, { text: 'never' }, { timeoutMs: 30_000 }, cancel.signal),
    );
    await vi.waitFor(() => expect(page.calls).toContain('text'));
    cancel.abort();
    expect(await waiting).toBe('BROWSER_CANCELLED');

    const snapshot = await world.kernel.snapshot('s1', tabId);
    expect(snapshot.snapshot?.text).toContain('button "ok"');
  });

  it('取消之后等待不再继续探测页面', async () => {
    const world = setup();
    const { tabId, page } = await opened(world);
    const cancel = new AbortController();
    const waiting = codeOf(
      world.kernel.wait('s1', tabId, { text: 'never' }, { timeoutMs: 30_000 }, cancel.signal),
    );
    await vi.waitFor(() => expect(page.calls).toContain('text'));
    cancel.abort();
    await waiting;
    // 排在它后面的调用轮到时，被取消的那次等待已经收场：此后探测次数不再增加。
    await world.kernel.list('s1');
    const probes = page.calls.filter((call) => call === 'text').length;
    await world.kernel.list('s1');
    await world.kernel.list('s1');
    expect(page.calls.filter((call) => call === 'text')).toHaveLength(probes);
  });

  it('导航途中取消：调用立刻结算；底层导航落地之前，同会话的下一次调用不会插进来', async () => {
    const world = setup();
    const { tabId, page } = await opened(world);
    const gate = deferred();
    page.gotoGate = gate.promise;
    const cancel = new AbortController();
    const navigating = codeOf(world.kernel.navigate('s1', tabId, B, cancel.signal));
    await vi.waitFor(() => expect(page.calls).toContain(`goto ${B}`));
    cancel.abort();
    expect(await navigating).toBe('BROWSER_CANCELLED');

    let listed = false;
    const listing = world.kernel.list('s1').then((tabs) => {
      listed = true;
      return tabs;
    });
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
    expect(listed).toBe(false);
    gate.release();
    expect((await listing).map((tab) => tab.id)).toEqual([tabId]);
  });

  it('打开途中取消：不留下调用方不知道的标签页', async () => {
    const world = setup();
    await opened(world);
    const gate = deferred();
    const browser = world.launcher.browser;
    const openPage = browser.openPage.bind(browser);
    // 新开的页面一出来就让它的导航停住。
    browser.openPage = async () => {
      const page = await openPage();
      page.gotoGate = gate.promise;
      return page;
    };
    const cancel = new AbortController();
    const opening = codeOf(world.kernel.open('s1', B, cancel.signal));
    await vi.waitFor(() => expect(browser.pages[1]?.calls).toContain(`goto ${B}`));
    const second = browser.pages[1];
    if (second === undefined) {
      throw new Error('no second page');
    }
    cancel.abort();
    expect(await opening).toBe('BROWSER_CANCELLED');
    gate.release();
    expect(await world.kernel.list('s1')).toHaveLength(1);
    expect(second.closed).toBe(true);
  });

  it('浏览器启动期间取消打开：不开标签页、不导航', async () => {
    const world = setup();
    const launching = deferred();
    world.launcher.gate = launching.promise;
    const cancel = new AbortController();
    const opening = codeOf(world.kernel.open('s1', A, cancel.signal));
    await vi.waitFor(() => expect(world.launcher.launches).toBe(1));
    cancel.abort();
    expect(await opening).toBe('BROWSER_CANCELLED');
    launching.release();
    // 排在同一会话后面的调用轮到时，被取消的那次打开已经收场。
    expect(await world.kernel.list('s1')).toEqual([]);
    expect(world.launcher.browser.pages).toEqual([]);
  });

  it('开标签页期间取消打开：关掉刚开的标签页，不导航', async () => {
    const world = setup();
    await opened(world);
    const browser = world.launcher.browser;
    const openPage = browser.openPage.bind(browser);
    const pageGate = deferred();
    browser.openPage = async () => {
      const page = await openPage();
      await pageGate.promise;
      return page;
    };
    const cancel = new AbortController();
    const opening = codeOf(world.kernel.open('s1', B, cancel.signal));
    await vi.waitFor(() => expect(browser.pages).toHaveLength(2));
    cancel.abort();
    expect(await opening).toBe('BROWSER_CANCELLED');
    pageGate.release();
    expect(await world.kernel.list('s1')).toHaveLength(1);
    const second = browser.pages[1];
    expect(second?.calls).toEqual(['close']);
    expect(second?.closed).toBe(true);
  });

  it('动作已经发出之后取消：不再取后置快照', async () => {
    const world = setup();
    const { tabId, page } = await opened(world);
    await world.kernel.snapshot('s1', tabId);
    const cancel = new AbortController();
    const settled = deferred();
    page.settle = async () => {
      page.calls.push('settle');
      cancel.abort();
      await settled.promise;
    };
    const before = page.calls.filter((call) => call === 'snapshot').length;
    const acting = codeOf(
      world.kernel.act(
        's1',
        tabId,
        { kind: 'click', ref: '1.e1' },
        { snapshot: {} },
        cancel.signal,
      ),
    );
    expect(await acting).toBe('BROWSER_CANCELLED');
    settled.release();
    await world.kernel.list('s1');
    expect(page.calls).toContain('click e1');
    expect(page.calls.filter((call) => call === 'snapshot')).toHaveLength(before);
  });
});

describe('取消还没轮到的调用', () => {
  it('排在前一个调用后面的动作被取消：立刻结算，轮到时也不执行', async () => {
    const world = setup();
    const { tabId, page } = await opened(world);
    await world.kernel.snapshot('s1', tabId);
    const gate = deferred();
    page.gotoGate = gate.promise;
    // 让这次导航以失败告终：页面没有换，编号仍然有效，点击若被执行就一定会发到页面上。
    page.gotoFailure = new Error('unreachable');
    const navigating = codeOf(world.kernel.navigate('s1', tabId, B));
    await vi.waitFor(() => expect(page.calls).toContain(`goto ${B}`));

    const cancel = new AbortController();
    const clicking = codeOf(
      world.kernel.act('s1', tabId, { kind: 'click', ref: '1.e1' }, {}, cancel.signal),
    );
    cancel.abort();
    // 前一个调用还卡着，被取消的这一个不必等它。
    expect(await clicking).toBe('BROWSER_CANCELLED');

    gate.release();
    await navigating;
    // 排在最后的调用轮到时，被取消的那一个本该已经执行过了。
    await world.kernel.list('s1');
    expect(page.calls.some((call) => call.startsWith('click'))).toBe(false);
  });

  it('排队中被取消的关闭标签页不执行：标签页还在', async () => {
    const world = setup();
    const { tabId, page } = await opened(world);
    const gate = deferred();
    page.gotoGate = gate.promise;
    const navigating = world.kernel.navigate('s1', tabId, B);
    await vi.waitFor(() => expect(page.calls).toContain(`goto ${B}`));
    const cancel = new AbortController();
    const closing = codeOf(world.kernel.closeTab('s1', tabId, cancel.signal));
    cancel.abort();
    expect(await closing).toBe('BROWSER_CANCELLED');
    gate.release();
    await navigating;
    expect((await world.kernel.list('s1')).map((tab) => tab.id)).toEqual([tabId]);
    expect(page.closed).toBe(false);
  });

  it('信号在调用之前就已中止：不执行', async () => {
    const world = setup();
    const { tabId, page } = await opened(world);
    const before = [...page.calls];
    expect(await codeOf(world.kernel.read('s1', tabId, {}, AbortSignal.abort()))).toBe(
      'BROWSER_CANCELLED',
    );
    await world.kernel.list('s1');
    expect(page.calls).toEqual(before);
  });

  it('不带信号的调用不受别人取消的影响', async () => {
    const world = setup();
    const { tabId, page } = await opened(world);
    page.text = 'hello';
    const cancel = new AbortController();
    const cancelled = codeOf(world.kernel.read('s1', tabId, {}, cancel.signal));
    const kept = world.kernel.read('s1', tabId);
    cancel.abort();
    await cancelled;
    expect((await kept).content?.text).toBe('hello');
  });
});
