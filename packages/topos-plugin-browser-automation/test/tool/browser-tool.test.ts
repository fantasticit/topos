/**
 * 工具层的行为用例：经平台的真实分发管线调用工具（见 `test/support/tool-harness.ts`），
 * 内核是真的，浏览器驱动是假的。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionSites } from '@/authority/session-sites.js';
import { createBrowserDetector } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { BROWSER_ERROR_CODES, BrowserKernelError } from '@/kernel/errors.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import type { BrowserKernel } from '@/kernel/types.js';
import { browserToolExtension } from '@/runtime.js';
import { deferred, fakeLauncher, PLAIN_FIELD } from '@test/kernel/support/fake-driver.js';
import { fixedSitePolicies } from '@test/support/site-policies.js';
import {
  startToolHarness,
  tabIdOf,
  type HarnessOptions,
  type ToolHarness,
} from '@test/support/tool-harness.js';

const SITE_A = 'http://127.0.0.1:8001';
const SITE_B = 'http://127.0.0.1:8002';
const TARGET_A = { kind: 'network', protocol: 'http', host: '127.0.0.1', port: 8001 };
const TARGET_B = { kind: 'network', protocol: 'http', host: '127.0.0.1', port: 8002 };
const BROWSER = '/usr/bin/chromium';

const harnesses: ToolHarness[] = [];

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.cleanup();
  }
});

/** 一套共用的假浏览器与登记；同一套上可以起多个会话。 */
function world(installed = true, policies = fixedSitePolicies('every-site')) {
  const launcher = fakeLauncher();
  const created: BrowserKernel[] = [];
  const sites = createSessionSites();
  const extension = browserToolExtension({
    policies,
    detector: createBrowserDetector({
      facts: () => ({
        platform: 'linux',
        env: {},
        homedir: '/home/someone',
        isExecutable: (file) => installed && file === BROWSER,
      }),
    }),
    kernels: createKernelRegistry(),
    sites,
    createKernel: ({ gate }) => {
      const kernel = createBrowserKernel({
        launch: launcher.launch,
        pollMs: 1,
        ...(gate === undefined ? {} : { gate }),
      });
      created.push(kernel);
      return kernel;
    },
  });
  const session = async (options: Omit<HarnessOptions, 'extension'> = {}) => {
    const harness = await startToolHarness({ extension, ...options });
    harnesses.push(harness);
    return harness;
  };
  return { launcher, created, sites, extension, session };
}

/** 打开一个页面并给它填上可辨认的内容。 */
async function openPage(
  harness: ToolHarness,
  launcher: ReturnType<typeof fakeLauncher>,
  url: string,
) {
  const opened = await harness.call({ action: 'open', url });
  const page = launcher.browser.pages.at(-1);
  if (page === undefined) {
    throw new Error(`open failed: ${opened.result.output}`);
  }
  page.pageTitle = `title-of-${url}`;
  page.snapshotText = `- button "go" [ref=e1]\n- text "structure-of-${url}"`;
  page.text = `text-of-${url}`;
  return { opened, page, tabId: tabIdOf(opened) };
}

describe('按站点审批', () => {
  it('首次到一个站点出一张卡，目标是该站点；按本会话允许后同站点不再出卡', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { opened, tabId } = await openPage(harness, launcher, `${SITE_A}/a`);
    expect(opened.status).toBe('ok');
    expect(harness.cards).toEqual([TARGET_A]);

    const snapshot = await harness.call({ action: 'snapshot', tabId });
    const acted = await harness.call({ action: 'act', tabId, kind: 'click', ref: '1.e1' });
    const read = await harness.call({ action: 'read', tabId });
    const waited = await harness.call({ action: 'wait', tabId, text: 'text-of' });
    expect([snapshot, acted, read, waited].map((one) => one.status)).toEqual([
      'ok',
      'ok',
      'ok',
      'ok',
    ]);
    expect(snapshot.result.output).toContain(`structure-of-${SITE_A}/a`);
    expect(read.result.output).toContain(`text-of-${SITE_A}/a`);
    expect(launcher.browser.pages[0]?.calls).toContain('click e1');
    expect(harness.cards).toEqual([TARGET_A]);
    expect(harness.rules).toEqual([
      expect.objectContaining({ effect: 'allow', scope: 'session', matcher: TARGET_A }),
    ]);
  });

  it('另一个站点另出一张卡；同站点换路径不出', async () => {
    const { launcher, session } = world();
    const harness = await session();
    await openPage(harness, launcher, `${SITE_A}/a`);
    await openPage(harness, launcher, `${SITE_A}/other`);
    await openPage(harness, launcher, `${SITE_B}/b`);
    expect(harness.cards).toEqual([TARGET_A, TARGET_B]);
  });

  it('只允许本次时，下一次调用同一站点再出卡', async () => {
    const { launcher, session } = world();
    const harness = await session({ answer: () => 'call' });
    const { tabId } = await openPage(harness, launcher, `${SITE_A}/a`);
    const snapshot = await harness.call({ action: 'snapshot', tabId });
    expect(snapshot.status).toBe('ok');
    expect(harness.cards).toEqual([TARGET_A, TARGET_A]);
    expect(harness.rules).toEqual([]);
  });

  it('用户拒绝时工具不执行，浏览器不启动', async () => {
    const { launcher, session } = world();
    const harness = await session({ answer: () => 'deny' });
    const opened = await harness.call({ action: 'open', url: `${SITE_A}/a` });
    expect(opened.status).toBe('rejected');
    expect(launcher.launches).toBe(0);
  });

  it('列出与关闭标签页不出卡，列表不带页面标题', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    const listed = await harness.call({ action: 'tabs' });
    expect(listed.status).toBe('ok');
    expect(listed.result.output).toContain(tabId);
    expect(listed.result.output).toContain(`${SITE_A}/a`);
    expect(listed.result.output).not.toContain(page.pageTitle);
    const closed = await harness.call({ action: 'close', tabId });
    expect(closed.status).toBe('ok');
    expect(page.closed).toBe(true);
    expect(harness.cards).toEqual([TARGET_A]);
  });

  it('自主审批模式下不出卡，但内容仍只给本次调用涉及的站点', async () => {
    const { launcher, session } = world();
    const harness = await session({ mode: 'autonomous' });
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    page.land(`${SITE_B}/b`);
    const snapshot = await harness.call({ action: 'snapshot', tabId });
    expect(harness.cards).toEqual([]);
    expect(snapshot.result.output).toContain('BROWSER_ORIGIN_UNAPPROVED');
    expect(snapshot.result.output).not.toContain('structure-of');
  });
});

describe('页面去了未获准的站点', () => {
  it('页面自己跳走后内容不返回，结果给出错误码与新站点；再次调用时为新站点出卡', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    page.land(`${SITE_B}/b`);
    page.pageTitle = 'title-on-b';
    page.text = 'text-on-b';

    const read = await harness.call({ action: 'read', tabId });
    expect(read.result.output).toContain('BROWSER_ORIGIN_UNAPPROVED');
    expect(read.result.output).toContain(SITE_B);
    expect(read.result.output).not.toContain('title-on-b');
    expect(read.result.output).not.toContain('text-on-b');
    expect(harness.cards).toEqual([TARGET_A]);

    const again = await harness.call({ action: 'read', tabId });
    expect(harness.cards).toEqual([TARGET_A, TARGET_B]);
    expect(again.result.output).toContain('text-on-b');
    expect(again.result.output).toContain('title-on-b');
  });

  it('导航被重定向到别的站点时同样不返回内容', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    page.redirectTo = `${SITE_B}/landing`;
    const navigated = await harness.call({ action: 'navigate', tabId, url: `${SITE_A}/next` });
    expect(navigated.result.output).toContain('BROWSER_ORIGIN_UNAPPROVED');
    expect(navigated.result.output).not.toContain(page.pageTitle);
  });

  it('动作之后的快照取到一半页面跳走，快照不返回', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    await harness.call({ action: 'snapshot', tabId });
    page.duringSnapshot = () => page.land(`${SITE_B}/b`);
    const acted = await harness.call({ action: 'act', tabId, kind: 'click', ref: '1.e1' });
    expect(page.calls).toContain('click e1');
    expect(acted.result.output).toContain('BROWSER_ORIGIN_UNAPPROVED');
    expect(acted.result.output).not.toContain('structure-of');
  });

  it('两个都按本会话允许过的站点之间跳转，也要再发起一次调用才给内容，但不再出卡', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    await openPage(harness, launcher, `${SITE_B}/b`);
    page.land(`${SITE_B}/moved`);
    const first = await harness.call({ action: 'snapshot', tabId });
    const second = await harness.call({ action: 'snapshot', tabId });
    expect(first.result.output).not.toContain('structure-of');
    expect(second.result.output).toContain('structure-of');
    expect(harness.cards).toEqual([TARGET_A, TARGET_B]);
  });

  it('审批卡还没答时标签页被同一批的另一次调用带到别的站点：获准的仍是原站点，新站点的内容不给', async () => {
    const { launcher, sites, session } = world();
    const hold = deferred();
    // 每次调用都出卡；读取那一次（第三个调用）的卡等导航落地之后才答。
    const harness = await session({
      answer: async (request) => {
        if (request.callId === 'call-3') {
          await hold.promise;
        }
        return 'call' as const;
      },
    });
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    page.redirectTo = `${SITE_B}/b`;
    const pending = harness.callAll([
      { action: 'navigate', tabId, url: `${SITE_A}/next` },
      { action: 'read', tabId },
    ]);
    await vi.waitFor(() =>
      expect(sites.originOfTab(harness.fixture.session.sessionId, tabId)).toBe(SITE_B),
    );
    page.text = 'text-on-b';
    hold.release();
    const [, read] = await pending;
    expect(harness.cards).toEqual([TARGET_A, TARGET_A, TARGET_A]);
    expect(read?.status).toBe('ok');
    expect(read?.result.output).toContain('BROWSER_ORIGIN_UNAPPROVED');
    expect(read?.result.output).not.toContain('text-on-b');
  });

  it('标签页已经不在获准站点上时动作不执行，下一次调用按它实际所在的站点审批', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    await harness.call({ action: 'snapshot', tabId });
    page.land(`${SITE_B}/b`);
    const acted = await harness.call({ action: 'act', tabId, kind: 'click', ref: '1.e1' });
    expect(acted.status).toBe('error');
    expect(page.calls).not.toContain('click e1');
    await harness.call({ action: 'snapshot', tabId });
    expect(harness.cards).toEqual([TARGET_A, TARGET_B]);
  });
});

describe('预检：必然失败的调用不出卡、不启动浏览器', () => {
  it.each([
    ['本地文件', 'file:///etc/passwd', 'BROWSER_URL_INVALID'],
    ['脚本地址', 'javascript:alert(1)', 'BROWSER_URL_INVALID'],
    ['云元数据地址', 'http://169.254.169.254/latest/meta-data/', 'BROWSER_URL_FORBIDDEN'],
    ['链路本地地址', 'http://[fe80::1]/', 'BROWSER_URL_FORBIDDEN'],
  ])('%s', async (_name, url, code) => {
    const { launcher, session } = world();
    const harness = await session();
    const opened = await harness.call({ action: 'open', url });
    expect(opened.status).toBe('error');
    expect(opened.result.output.startsWith(`${code}:`)).toBe(true);
    expect(opened.result.code).toBe('invalid-input');
    expect(harness.cards).toEqual([]);
    expect(launcher.launches).toBe(0);
  });

  it('入参不合法、标签页没见过', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const invalid = await harness.call({ action: 'open' });
    const unknown = await harness.call({ action: 'snapshot', tabId: 'nope' });
    expect(invalid.result.output.startsWith('BROWSER_INPUT_INVALID:')).toBe(true);
    expect(unknown.result.output.startsWith('BROWSER_TAB_NOT_FOUND:')).toBe(true);
    expect(unknown.result.code).toBe('resource-not-found');
    expect(harness.cards).toEqual([]);
    expect(launcher.launches).toBe(0);
  });

  it('已打开的标签页跳到云元数据地址后，不能再读它也不会为它出卡', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    page.land('http://169.254.169.254/latest/');
    await harness.call({ action: 'read', tabId });
    const read = await harness.call({ action: 'read', tabId });
    expect(read.result.output.startsWith('BROWSER_URL_FORBIDDEN:')).toBe(true);
    expect(harness.cards).toEqual([TARGET_A]);
  });

  it('标签页不在网页上时只能导航或关闭', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    page.land('about:blank');
    await harness.call({ action: 'tabs' });
    const read = await harness.call({ action: 'read', tabId });
    expect(read.result.output.startsWith('BROWSER_TAB_NOT_WEB:')).toBe(true);
    const navigated = await harness.call({ action: 'navigate', tabId, url: `${SITE_A}/back` });
    expect(navigated.status).toBe('ok');
  });
});

describe('会话隔离与并发', () => {
  it('别的会话的标签页用不了，也不出卡', async () => {
    const { launcher, session } = world();
    const mine = await session({ sessionId: 'session-one' });
    const theirs = await session({ sessionId: 'session-two' });
    const { tabId } = await openPage(mine, launcher, `${SITE_A}/a`);
    const read = await theirs.call({ action: 'read', tabId });
    expect(read.result.output.startsWith('BROWSER_TAB_NOT_FOUND:')).toBe(true);
    expect(theirs.cards).toEqual([]);
    expect(launcher.launches).toBe(1);
  });

  it('同一批并行的调用各自拿到自己获准站点的内容', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const a = await openPage(harness, launcher, `${SITE_A}/a`);
    const b = await openPage(harness, launcher, `${SITE_B}/b`);
    const [readA, readB, snapshotA] = await harness.callAll([
      { action: 'read', tabId: a.tabId },
      { action: 'read', tabId: b.tabId },
      { action: 'snapshot', tabId: a.tabId },
    ]);
    expect(readA?.result.output).toContain(`text-of-${SITE_A}/a`);
    expect(readB?.result.output).toContain(`text-of-${SITE_B}/b`);
    expect(snapshotA?.result.output).toContain(`structure-of-${SITE_A}/a`);
  });
});

describe('运行时拒绝', () => {
  it('密码框拒填：内核的错误码原样成为结果，页面没有被写入', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    page.fields.set('e1', { ...PLAIN_FIELD, type: 'password' });
    await harness.call({ action: 'snapshot', tabId });
    const typed = await harness.call({
      action: 'act',
      tabId,
      kind: 'type',
      ref: '1.e1',
      text: 'hunter2',
    });
    expect(typed.status).toBe('error');
    expect(typed.result.output.startsWith('BROWSER_FIELD_SENSITIVE:')).toBe(true);
    expect(page.calls.some((call) => call.startsWith('fill'))).toBe(false);
  });

  it('只读沙箱下交互类动作被拒，读类动作照常', async () => {
    const { launcher, session } = world();
    const harness = await session({ sandbox: 'read-only', mode: 'autonomous' });
    const { tabId, page } = await openPage(harness, launcher, `${SITE_A}/a`);
    const snapshot = await harness.call({ action: 'snapshot', tabId });
    const acted = await harness.call({ action: 'act', tabId, kind: 'click', ref: '1.e1' });
    expect(snapshot.status).toBe('ok');
    expect(acted.result.code).toBe('read-only-mode');
    expect(page.calls).not.toContain('click e1');
  });

  it('本机没有可用的浏览器时调用即返回明确结果，不创建内核', async () => {
    const { created, session } = world(false);
    const harness = await session();
    const opened = await harness.call({ action: 'open', url: `${SITE_A}/a` });
    expect(opened.status).toBe('error');
    expect(opened.result.output.startsWith('BROWSER_UNAVAILABLE:')).toBe(true);
    expect(opened.result.code).toBe('launch-failed');
    expect(created).toEqual([]);
  });
});

describe('内核错误码到工具结果', () => {
  /** 一个每次调用都以给定错误码失败的内核。 */
  function failing(code: (typeof BROWSER_ERROR_CODES)[number]) {
    const fail = async (): Promise<never> => {
      throw new BrowserKernelError(code, 'internal detail');
    };
    const kernel: BrowserKernel = {
      isRunning: () => false,
      show: fail,
      reveal: fail,
      hold: (work) => work(),
      open: fail,
      navigate: fail,
      list: async () => [],
      closeTab: fail,
      snapshot: fail,
      act: fail,
      read: fail,
      wait: fail,
      screenshot: fail,
      peek: fail,
      endSession: async () => undefined,
      clearData: fail,
      importCookies: fail,
      close: async () => undefined,
    };
    return browserToolExtension({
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
      createKernel: () => kernel,
    });
  }

  it.each(BROWSER_ERROR_CODES)('%s 原样出现在结果最前，技术细节不外泄', async (code) => {
    const harness = await startToolHarness({ extension: failing(code), mode: 'autonomous' });
    harnesses.push(harness);
    const opened = await harness.call({ action: 'open', url: `${SITE_A}/a` });
    expect(opened.status).toBe('error');
    expect(opened.result.ok).toBe(false);
    expect(opened.result.output.startsWith(`${code}:`)).toBe(true);
    expect(opened.result.output).not.toContain('internal detail');
  });

  it.each([
    ['BROWSER_ACTION_TIMEOUT', 'timeout'],
    ['BROWSER_WAIT_TIMEOUT', 'timeout'],
    ['BROWSER_LAUNCH_FAILED', 'launch-failed'],
    ['BROWSER_TAB_NOT_FOUND', 'resource-not-found'],
    ['BROWSER_REF_STALE', 'invalid-input'],
    ['BROWSER_NAVIGATION_FAILED', 'command-failed'],
  ] as const)('%s 归到 %s 一类', async (code, kind) => {
    const harness = await startToolHarness({ extension: failing(code), mode: 'autonomous' });
    harnesses.push(harness);
    const opened = await harness.call({ action: 'open', url: `${SITE_A}/a` });
    expect(opened.result.code).toBe(kind);
  });
});
