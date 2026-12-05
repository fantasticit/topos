import { describe, expect, it, vi } from 'vitest';
import { BrowserKernelError } from '@/kernel/errors.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { deferred, fakeLauncher } from '@test/kernel/support/fake-driver.js';

const A = 'http://127.0.0.1:8001/a';
const B = 'http://127.0.0.1:8002/b';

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

describe('启动与关闭', () => {
  it('创建内核不启动浏览器，第一次需要页面时才启动', async () => {
    const { launcher, kernel } = setup();
    expect(launcher.launches).toBe(0);
    expect(kernel.isRunning()).toBe(false);
    expect(await kernel.list('s1')).toEqual([]);
    await kernel.endSession('s1');
    expect(launcher.launches).toBe(0);
    await kernel.open('s1', A);
    expect(launcher.launches).toBe(1);
    expect(kernel.isRunning()).toBe(true);
  });

  it('并发的首批调用只启动一次', async () => {
    const { launcher, kernel } = setup();
    const gate = deferred();
    launcher.gate = gate.promise;
    const opening = [kernel.open('s1', A), kernel.open('s2', B), kernel.open('s3', A)];
    gate.release();
    await Promise.all(opening);
    expect(launcher.launches).toBe(1);
    expect(launcher.browser.pages).toHaveLength(3);
  });

  it('启动失败报启动失败，下一次调用重新尝试', async () => {
    const { launcher, kernel } = setup();
    launcher.failure = new Error('spawn failed');
    expect(await codeOf(kernel.open('s1', A))).toBe('BROWSER_LAUNCH_FAILED');
    launcher.failure = undefined;
    await kernel.open('s1', A);
    expect(launcher.launches).toBe(2);
  });

  it('关闭会关掉浏览器并清空登记；关闭是终态，之后的调用不会把浏览器重新拉起来', async () => {
    const { launcher, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    await kernel.close();
    await kernel.close();
    expect(launcher.browser.closeCalls).toBe(1);
    expect(kernel.isRunning()).toBe(false);
    expect(await kernel.list('s1')).toEqual([]);
    expect(await codeOf(kernel.snapshot('s1', tab.id))).toBe('BROWSER_TAB_NOT_FOUND');
    expect(await codeOf(kernel.open('s1', A))).toBe('BROWSER_CLOSED');
    expect(launcher.launches).toBe(1);
  });

  it('启动途中要求关闭：等启动完成后照样关掉，在途的打开失败且不留下标签页', async () => {
    const { launcher, kernel } = setup();
    const gate = deferred();
    launcher.gate = gate.promise;
    const opening = codeOf(kernel.open('s1', A));
    await vi.waitFor(() => expect(launcher.launches).toBe(1));
    const closing = kernel.close();
    gate.release();
    await closing;
    expect(await opening).toBe('BROWSER_CLOSED');
    expect(launcher.browser.closeCalls).toBe(1);
    expect(launcher.browser.pages).toEqual([]);
    expect(kernel.isRunning()).toBe(false);
  });

  it('已提交但还没轮到的调用在关闭之后不会启动浏览器', async () => {
    const { launcher, kernel } = setup();
    const opening = codeOf(kernel.open('s1', A));
    await kernel.close();
    expect(await opening).toBe('BROWSER_CLOSED');
    expect(launcher.launches).toBe(0);
  });

  it('浏览器自己退出后登记清空，下一次调用重新启动', async () => {
    const { launcher, kernel } = setup();
    await kernel.open('s1', A);
    launcher.browser.die();
    expect(kernel.isRunning()).toBe(false);
    expect(await kernel.list('s1')).toEqual([]);
    await kernel.open('s1', A);
    expect(launcher.launches).toBe(2);
  });
});

describe('把浏览器交给用户', () => {
  it('没启动时先启动，再把窗口带到前台；不给任何会话登记标签页', async () => {
    const { launcher, kernel } = setup();
    await kernel.show();
    expect(launcher.launches).toBe(1);
    expect(launcher.browser.showCalls).toBe(1);
    expect(await kernel.list('s1')).toEqual([]);
    await kernel.show();
    expect(launcher.launches).toBe(1);
    expect(launcher.browser.showCalls).toBe(2);
  });

  it('启动失败报启动失败；窗口带不到前台报开页失败；关闭之后不再拉起浏览器', async () => {
    const { launcher, kernel } = setup();
    launcher.failure = new Error('spawn failed');
    expect(await codeOf(kernel.show())).toBe('BROWSER_LAUNCH_FAILED');
    launcher.failure = undefined;
    await kernel.show();
    launcher.browser.showFailure = new Error('no window');
    expect(await codeOf(kernel.show())).toBe('BROWSER_OPEN_FAILED');
    await kernel.close();
    expect(await codeOf(kernel.show())).toBe('BROWSER_CLOSED');
    expect(launcher.launches).toBe(2);
  });
});

describe('标签页登记', () => {
  it('打开的标签页归发起的会话，列表给出地址与站点', async () => {
    const { kernel } = setup();
    const opened = await kernel.open('s1', A);
    expect(opened).toMatchObject({
      blocked: false,
      tab: { url: A, origin: 'http://127.0.0.1:8001' },
    });
    const second = await kernel.open('s1', B);
    expect(second.tab.id).not.toBe(opened.tab.id);
    expect((await kernel.list('s1')).map((one) => one.url)).toEqual([A, B]);
  });

  it('只接受 http 与 https 地址，其余在开页之前就拒绝', async () => {
    const { launcher, kernel } = setup();
    for (const url of ['file:///etc/passwd', 'chrome://settings', 'javascript:alert(1)', 'nope']) {
      expect(await codeOf(kernel.open('s1', url))).toBe('BROWSER_URL_INVALID');
    }
    expect(launcher.launches).toBe(0);
    const { tab } = await kernel.open('s1', A);
    expect(await codeOf(kernel.navigate('s1', tab.id, 'file:///etc/passwd'))).toBe(
      'BROWSER_URL_INVALID',
    );
    expect(launcher.browser.pages[0]?.url()).toBe(A);
  });

  it('别的会话看不见也操作不了这个标签页', async () => {
    const { launcher, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    expect(await kernel.list('s2')).toEqual([]);
    const attempts = [
      kernel.snapshot('s2', tab.id),
      kernel.read('s2', tab.id),
      kernel.navigate('s2', tab.id, B),
      kernel.act('s2', tab.id, { kind: 'scroll' }),
      kernel.wait('s2', tab.id, { text: 'x' }),
      kernel.closeTab('s2', tab.id),
    ];
    for (const attempt of attempts) {
      expect(await codeOf(attempt)).toBe('BROWSER_TAB_NOT_FOUND');
    }
    const page = launcher.browser.pages[0];
    expect(page?.closed).toBe(false);
    expect(page?.calls).toEqual([`goto ${A}`]);
  });

  it('关闭标签页后它从列表消失，再用报找不到', async () => {
    const { launcher, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    await kernel.closeTab('s1', tab.id);
    expect(launcher.browser.pages[0]?.closed).toBe(true);
    expect(await kernel.list('s1')).toEqual([]);
    expect(await codeOf(kernel.snapshot('s1', tab.id))).toBe('BROWSER_TAB_NOT_FOUND');
  });

  it('用户自己关掉的标签页也从登记里消失', async () => {
    const { launcher, kernel } = setup();
    await kernel.open('s1', A);
    launcher.browser.pages[0]?.shut();
    expect(await kernel.list('s1')).toEqual([]);
  });

  it('会话结束时关掉它的全部标签页，别的会话的不动', async () => {
    const { launcher, kernel } = setup();
    await kernel.open('s1', A);
    await kernel.open('s1', B);
    await kernel.open('s2', A);
    await kernel.endSession('s1');
    expect(launcher.browser.pages.map((page) => page.closed)).toEqual([true, true, false]);
    expect(await kernel.list('s1')).toEqual([]);
    expect(await kernel.list('s2')).toHaveLength(1);
  });

  it('页面打开的新标签页归来源页所属的会话；没有来源的页面对谁都不可见', async () => {
    const { launcher, kernel } = setup();
    await kernel.open('s1', A);
    await kernel.open('s2', B);
    const [first] = launcher.browser.pages;
    const popup = launcher.browser.emitPage(first?.id);
    popup.currentUrl = `${A}/popup`;
    const stray = launcher.browser.emitPage(undefined);
    stray.currentUrl = `${B}/stray`;
    const unknownOpener = launcher.browser.emitPage('target-999');
    unknownOpener.currentUrl = `${B}/unknown`;
    expect((await kernel.list('s1')).map((one) => one.url)).toEqual([A, `${A}/popup`]);
    expect((await kernel.list('s2')).map((one) => one.url)).toEqual([B]);
    await kernel.endSession('s1');
    expect(popup.closed).toBe(true);
    expect(stray.closed).toBe(false);
    expect(unknownOpener.closed).toBe(false);
  });

  it('打开时导航失败：不留下半开的标签页', async () => {
    const { launcher, kernel } = setup();
    await kernel.open('s1', A);
    const browser = launcher.browser;
    const original = browser.openPage.bind(browser);
    browser.openPage = async () => {
      const page = await original();
      page.gotoFailure = new Error('net::ERR_CONNECTION_REFUSED');
      return page;
    };
    expect(await codeOf(kernel.open('s1', B))).toBe('BROWSER_NAVIGATION_FAILED');
    expect(await kernel.list('s1')).toHaveLength(1);
    expect(browser.pages[1]?.closed).toBe(true);
  });
});

describe('会话内串行', () => {
  it('同一会话的调用排队，前一个没结束后一个不碰页面；别的会话不受影响', async () => {
    const { launcher, kernel } = setup();
    const { tab } = await kernel.open('s1', A);
    const other = await kernel.open('s2', B);
    const page = launcher.browser.pages[0];
    const gate = deferred();
    if (page !== undefined) {
      page.gotoGate = gate.promise;
    }
    const navigating = kernel.navigate('s1', tab.id, `${A}?next`);
    const reading = kernel.read('s1', tab.id);
    // 另一个会话此时照常完成：既证明互不阻塞，也给了排队的调用足够的调度机会。
    await kernel.read('s2', other.tab.id);
    await kernel.snapshot('s2', other.tab.id);
    expect(page?.calls).toEqual([`goto ${A}`, `goto ${A}?next`]);
    gate.release();
    await Promise.all([navigating, reading]);
    expect(page?.calls).toEqual([`goto ${A}`, `goto ${A}?next`, 'text']);
  });
});
