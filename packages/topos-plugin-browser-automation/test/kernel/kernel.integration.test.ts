/**
 * 真实浏览器集成测试：用本机的 Chrome / Chromium 与本机静态站点，走与产品相同的启动路径
 * （有界面、静默启动、私有管道）。资料目录是测试临时目录；每条用例结束都关闭浏览器，
 * 并核对该资料目录没有残留进程。本机找不到浏览器时整组跳过并打印原因。
 */
import { execFile } from 'node:child_process';
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium, type BrowserContext } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { isExecutableFile } from '@/detect.js';
import { BrowserKernelError } from '@/kernel/errors.js';
import { createBrowserKernel, createLocalBrowserKernel } from '@/kernel/index.js';
import { launchBrowser } from '@/kernel/playwright-driver.js';
import { listProfileProcesses } from '@/kernel/process-exit.js';
import type { BrowserKernel, OriginGate } from '@/kernel/types.js';
import { locateBrowser } from '@/locate.js';
import { probeBrowser } from '@/probe.js';
import { startStaticSite, type StaticSite } from '@test/kernel/support/static-site.js';

const located = locateBrowser({
  platform: process.platform,
  env: process.env,
  homedir: homedir(),
  isExecutable: isExecutableFile,
});
const executable = located.kind === 'found' ? located.executable : undefined;
if (executable === undefined) {
  console.warn('跳过真实浏览器集成测试：本机没有找到 Chrome 或 Chromium。');
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof BrowserKernelError ? error.code : `unexpected: ${String(error)}`;
  }
  return 'no-error';
}

const run = promisify(execFile);

/** macOS 当前前台应用的某一项信息（`lsappinfo`，不需要辅助功能权限）。 */
async function frontmostInfo(key: 'pid' | 'name'): Promise<string> {
  const front = (await run('lsappinfo', ['front'])).stdout.trim();
  return (await run('lsappinfo', ['info', '-only', key, front])).stdout;
}

/** macOS 当前前台应用的进程号；查不到时为 undefined。 */
async function frontmostPid(): Promise<number | undefined> {
  const pid = /=\s*(\d+)/u.exec(await frontmostInfo('pid'))?.[1];
  return pid === undefined ? undefined : Number(pid);
}

/**
 * 前台应用只在 macOS 上查得到；屏幕锁定时前台固定是登录窗口，任何应用都上不来，这时
 * 「带到前台」无从观察，只能跳过并说明原因。
 */
async function frontmostUnobservable(): Promise<string | undefined> {
  if (process.platform !== 'darwin') {
    return '不是 macOS';
  }
  return (await frontmostInfo('name')).includes('loginwindow') ? '屏幕已锁定' : undefined;
}

const frontmostSkipReason = executable === undefined ? undefined : await frontmostUnobservable();
if (frontmostSkipReason !== undefined) {
  console.warn(`跳过「带到前台」的真实浏览器用例：${frontmostSkipReason}。`);
}

function refOf(text: string | undefined, name: string): string {
  const match = new RegExp(`"${name}" \\[ref=([^\\]]+)\\]`, 'u').exec(text ?? '');
  if (match?.[1] === undefined) {
    throw new Error(`no ref for ${name} in:\n${text}`);
  }
  return match[1];
}

describe.skipIf(executable === undefined)('真实浏览器', { timeout: 90_000 }, () => {
  let site: StaticSite;
  let profileDir: string;
  const kernels: BrowserKernel[] = [];

  const kernelOn = (gate?: OriginGate): BrowserKernel => {
    const kernel = createLocalBrowserKernel({
      executable: executable as string,
      profileDir,
      dataDir: path.dirname(profileDir),
      ...(gate === undefined ? {} : { gate }),
    });
    kernels.push(kernel);
    return kernel;
  };

  const shutDown = async (kernel: BrowserKernel) => {
    await kernel.close();
    expect(await listProfileProcesses(profileDir)).toEqual([]);
  };

  beforeAll(async () => {
    site = await startStaticSite();
  });
  afterAll(async () => {
    await site.close();
  });
  afterEach(async () => {
    try {
      for (const kernel of kernels.splice(0)) {
        await shutDown(kernel);
      }
    } finally {
      await rm(profileDir, { recursive: true, force: true });
    }
  });

  // 每条用例一份全新的资料目录。
  const fresh = async () => {
    profileDir = await mkdtemp(path.join(tmpdir(), 'topos-browser-automation-test-'));
    return kernelOn();
  };

  it('打开页面拿到带编号的快照，按编号输入、点击、选择、按键', async () => {
    const kernel = await fresh();
    const opened = await kernel.open('s1', `${site.base}/`);
    expect(opened).toMatchObject({
      blocked: false,
      tab: { url: `${site.base}/`, origin: site.origin, title: 'Home' },
    });
    const tabId = opened.tab.id;
    const { snapshot } = await kernel.snapshot('s1', tabId);
    expect(snapshot?.text).toContain('heading "Home page"');
    const name = refOf(snapshot?.text, 'Name');
    expect(name).toMatch(/^\d+\.\S+$/u);

    await kernel.act('s1', tabId, { kind: 'type', ref: name, text: 'Ada' });
    await kernel.act('s1', tabId, { kind: 'click', ref: refOf(snapshot?.text, 'Greet') });
    await kernel.act('s1', tabId, {
      kind: 'select',
      ref: refOf(snapshot?.text, 'Color'),
      values: ['g'],
    });
    const pressed = await kernel.act(
      's1',
      tabId,
      { kind: 'press', ref: name, key: 'Enter' },
      { snapshot: {} },
    );
    expect(pressed.tab.origin).toBe(site.origin);
    expect(pressed.snapshot?.text).toContain('Hello, Ada');
    const read = await kernel.read('s1', tabId);
    expect(read.content?.text).toContain('Hello, Ada');
    expect(read.content?.text).toContain('picked:g');
    expect(read.content?.text).toContain('entered');

    const cut = await kernel.snapshot('s1', tabId, { maxChars: 120 });
    expect(cut.snapshot?.truncated).toBe(true);
    expect(cut.snapshot?.text.length).toBeLessThanOrEqual(120);
  });

  it('页面跳转后旧编号报过期，重新取快照后可继续操作', async () => {
    const kernel = await fresh();
    const { tab } = await kernel.open('s1', `${site.base}/`);
    const { snapshot } = await kernel.snapshot('s1', tab.id);
    const greet = refOf(snapshot?.text, 'Greet');
    await kernel.act('s1', tab.id, { kind: 'click', ref: refOf(snapshot?.text, 'Next page') });
    const arrived = await kernel.wait('s1', tab.id, { text: 'Second page' });
    expect(arrived.tab.url).toBe(`${site.base}/next`);
    expect(await codeOf(kernel.act('s1', tab.id, { kind: 'click', ref: greet }))).toBe(
      'BROWSER_REF_STALE',
    );
    const again = await kernel.snapshot('s1', tab.id);
    const clicked = await kernel.act('s1', tab.id, {
      kind: 'click',
      ref: refOf(again.snapshot?.text, 'Greet'),
    });
    expect(clicked.blocked).toBe(false);
  });

  it('点链接开出的新标签页归发起的会话；别的会话看不见也操作不了', async () => {
    const kernel = await fresh();
    const mine = await kernel.open('s1', `${site.base}/`);
    const theirs = await kernel.open('s2', `${site.base}/next`);
    const { snapshot } = await kernel.snapshot('s1', mine.tab.id);
    await kernel.act('s1', mine.tab.id, { kind: 'click', ref: refOf(snapshot?.text, 'New tab') });
    await vi.waitFor(async () => expect(await kernel.list('s1')).toHaveLength(2), {
      timeout: 10_000,
    });
    const popup = (await kernel.list('s1')).find((one) => one.id !== mine.tab.id);
    await kernel.wait('s1', popup?.id ?? '', { text: 'Popup page' });
    expect((await kernel.read('s1', popup?.id ?? '')).tab.url).toBe(`${site.base}/popup`);

    expect((await kernel.list('s2')).map((one) => one.id)).toEqual([theirs.tab.id]);
    expect(await codeOf(kernel.snapshot('s2', popup?.id ?? ''))).toBe('BROWSER_TAB_NOT_FOUND');
    expect(await codeOf(kernel.read('s2', mine.tab.id))).toBe('BROWSER_TAB_NOT_FOUND');
    expect(
      await codeOf(
        kernel.act('s2', mine.tab.id, { kind: 'click', ref: refOf(snapshot?.text, 'Greet') }),
      ),
    ).toBe('BROWSER_TAB_NOT_FOUND');
  });

  it('会话结束时它的标签页全部关掉，别的会话照常可用', async () => {
    const kernel = await fresh();
    const first = await kernel.open('s1', `${site.base}/`);
    await kernel.open('s1', `${site.base}/next`);
    const other = await kernel.open('s2', `${site.base}/popup`);
    await kernel.endSession('s1');
    expect(await kernel.list('s1')).toEqual([]);
    expect(await codeOf(kernel.read('s1', first.tab.id))).toBe('BROWSER_TAB_NOT_FOUND');
    expect((await kernel.read('s2', other.tab.id)).content?.text).toContain('Popup page');
    expect(kernel.isRunning()).toBe(true);
  });

  it('密码、验证码、银行卡字段拒绝代填，已有的值在快照里打码', async () => {
    const kernel = await fresh();
    const { tab } = await kernel.open('s1', `${site.base}/`);
    const { snapshot } = await kernel.snapshot('s1', tab.id);
    expect(snapshot?.text).not.toContain('s3cret');
    for (const field of ['Password', 'Code', 'Card']) {
      const ref = refOf(snapshot?.text, field);
      expect(await codeOf(kernel.act('s1', tab.id, { kind: 'type', ref, text: '4242' }))).toBe(
        'BROWSER_FIELD_SENSITIVE',
      );
      expect(await codeOf(kernel.act('s1', tab.id, { kind: 'press', ref, key: '4' }))).toBe(
        'BROWSER_FIELD_SENSITIVE',
      );
    }
    // 页面对这三个字段的每次输入都计数：一次都没有发生。
    expect((await kernel.read('s1', tab.id)).content?.text).toContain('typed:0');
  });

  it('页面跳到未放行的站点后内容不返回，只告知去了哪里', async () => {
    profileDir = await mkdtemp(path.join(tmpdir(), 'topos-browser-automation-test-'));
    const kernel = kernelOn((visit) => visit.origin === site.origin);
    const { tab } = await kernel.open('s1', `${site.base}/`);
    const { snapshot } = await kernel.snapshot('s1', tab.id);
    await kernel.act('s1', tab.id, { kind: 'click', ref: refOf(snapshot?.text, 'Other site') });
    await vi.waitFor(async () => expect((await kernel.read('s1', tab.id)).blocked).toBe(true), {
      timeout: 10_000,
    });
    const read = await kernel.read('s1', tab.id);
    expect(read).toEqual({
      blocked: true,
      tab: { id: tab.id, url: `${site.otherOrigin}/next`, origin: site.otherOrigin },
    });
    expect((await kernel.snapshot('s1', tab.id)).snapshot).toBeUndefined();
    expect(await codeOf(kernel.open('s1', `${site.otherOrigin}/`))).toBe('BROWSER_ORIGIN_BLOCKED');
  });

  it('内嵌的别站框架：内容不进快照与读取结果，里面的编号不可操作；同站框架照常', async () => {
    profileDir = await mkdtemp(path.join(tmpdir(), 'topos-browser-automation-test-'));
    const kernel = kernelOn((visit) => visit.origin === site.origin);
    const sameHost = new URL(site.origin).host;
    const otherHost = new URL(site.otherOrigin).host;
    const { tab } = await kernel.open('s1', `${site.base}/framed`);
    // 两个框架都加载完再取快照：否则「没有别站内容」可能只是它还没加载出来。
    await kernel.wait('s1', tab.id, { text: `loaded:${sameHost}` });
    await kernel.wait('s1', tab.id, { text: `loaded:${otherHost}` });

    const { snapshot } = await kernel.snapshot('s1', tab.id);
    expect(snapshot?.text).not.toContain(`embedded:${otherHost}`);
    expect(snapshot?.text).not.toContain(`Press ${otherHost}`);
    expect(snapshot?.text).toContain(site.otherOrigin);
    expect(snapshot?.text).toContain(`embedded:${sameHost}`);
    expect(snapshot?.text).toContain('button "Inline button"');
    expect((await kernel.read('s1', tab.id)).content?.text).not.toContain(`embedded:${otherHost}`);

    // 别站框架里那个按钮的编号没有给出来，只能猜：两份被嵌页面结构相同，编号只差框架前缀。
    const same = refOf(snapshot?.text, `Press ${sameHost}`);
    const guesses = Array.from({ length: 9 }, (_, index) =>
      same.replace(/\.f\d+/u, `.f${String(index + 1)}`),
    ).filter((ref) => ref !== same);
    const refused: string[] = [];
    for (const ref of guesses) {
      refused.push(await codeOf(kernel.act('s1', tab.id, { kind: 'click', ref })));
    }
    expect(refused).toContain('BROWSER_FRAME_BLOCKED');
    expect(refused.filter((code) => !/^BROWSER_(FRAME_BLOCKED|REF_INVALID)$/u.test(code))).toEqual(
      [],
    );

    await kernel.act('s1', tab.id, { kind: 'click', ref: same });
    await kernel.wait('s1', tab.id, { text: `clicked:${sameHost}` });
    expect((await kernel.read('s1', tab.id)).content?.text).not.toContain(`clicked:${otherHost}`);
  });

  it('写入 Cookie 后正常关闭，再启动仍然在（含会话级 Cookie）', async () => {
    const first = await fresh();
    await first.open('s1', `${site.base}/set-cookie`);
    kernels.splice(0);
    await shutDown(first);

    const second = kernelOn();
    const { tab } = await second.open('s1', `${site.base}/show-cookie`);
    await second.wait('s1', tab.id, { text: 'cookies:' });
    const text = (await second.read('s1', tab.id)).content?.text ?? '';
    expect(text).toContain('kept=yes');
    expect(text).toContain('visit=yes');
  });

  it('空闲回收：到点后浏览器进程退出；再次打开重新启动，登录状态仍在', async () => {
    profileDir = await mkdtemp(path.join(tmpdir(), 'topos-browser-automation-test-'));
    // 时限由注入的定时器缩短：内核要等 10 分钟的地方，这里先只等 300 毫秒。
    let idleMs = 300;
    const kernel = createBrowserKernel({
      launch: () => launchBrowser({ executable: executable as string, profileDir }),
      timers: {
        now: () => Date.now(),
        set: (run) => setTimeout(run, idleMs),
        clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
    });
    kernels.push(kernel);
    const { tab } = await kernel.open('s1', `${site.base}/set-cookie`);
    await vi.waitFor(
      async () => {
        expect(kernel.isRunning()).toBe(false);
        expect(await listProfileProcesses(profileDir)).toEqual([]);
      },
      { timeout: 30_000, interval: 100 },
    );
    expect(await codeOf(kernel.snapshot('s1', tab.id))).toBe('BROWSER_TAB_NOT_FOUND');

    // 重新启动之后不再回收，免得它在下面几步之间又被关掉。
    idleMs = 3_600_000;
    const again = await kernel.open('s1', `${site.base}/show-cookie`);
    expect(kernel.isRunning()).toBe(true);
    await kernel.wait('s1', again.tab.id, { text: 'cookies:' });
    const text = (await kernel.read('s1', again.tab.id)).content?.text ?? '';
    expect(text).toContain('kept=yes');
    expect(text).toContain('visit=yes');
  });

  it('清除浏览数据：进程退出、资料目录清空；再打开时登录状态不在了，浏览器照常可用', async () => {
    const kernel = await fresh();
    await kernel.open('s1', `${site.base}/set-cookie`);
    // 先确认 Cookie 确实在：否则下面的「不在了」什么都证明不了。
    const before = await kernel.open('s1', `${site.base}/show-cookie`);
    await kernel.wait('s1', before.tab.id, { text: 'cookies:' });
    expect((await kernel.read('s1', before.tab.id)).content?.text).toContain('kept=yes');

    await kernel.clearData();
    expect(kernel.isRunning()).toBe(false);
    expect(await listProfileProcesses(profileDir)).toEqual([]);
    expect(await readdir(profileDir)).toEqual([]);
    expect(await codeOf(kernel.snapshot('s1', before.tab.id))).toBe('BROWSER_TAB_NOT_FOUND');

    const after = await kernel.open('s1', `${site.base}/show-cookie`);
    expect(kernel.isRunning()).toBe(true);
    await kernel.wait('s1', after.tab.id, { text: 'cookies:' });
    const text = (await kernel.read('s1', after.tab.id)).content?.text ?? '';
    expect(text).not.toContain('kept=yes');
    expect(text).not.toContain('visit=yes');
    // 全新的资料上照常能写入：再登录一次，状态又在了。
    await kernel.open('s1', `${site.base}/set-cookie`);
    const again = await kernel.open('s1', `${site.base}/show-cookie`);
    await kernel.wait('s1', again.tab.id, { text: 'cookies:' });
    expect((await kernel.read('s1', again.tab.id)).content?.text).toContain('kept=yes');
  });

  it('空闲回收：最后一次调用之后页面上有用户输入，到点不回收，推迟到那次输入之后满时限', async () => {
    profileDir = await mkdtemp(path.join(tmpdir(), 'topos-browser-automation-test-'));
    // 用户的输入只能经驱动库在调用之外模拟：截下驱动层起的浏览器上下文，绕过内核直接操作页面。
    const contexts: BrowserContext[] = [];
    const launchContext = chromium.launchPersistentContext.bind(chromium);
    const spy = vi
      .spyOn(chromium, 'launchPersistentContext')
      .mockImplementation(async (...args) => {
        const context = await launchContext(...args);
        contexts.push(context);
        return context;
      });
    // 时钟整体加速：内核的 10 分钟在这里是 3 秒，时刻与时限按同一个比例换算。
    const scale = 200;
    /** 每次到点之后浏览器是否还在。 */
    const afterDue: boolean[] = [];
    const kernel = createBrowserKernel({
      launch: () => launchBrowser({ executable: executable as string, profileDir }),
      timers: {
        now: () => Date.now() * scale,
        set: (run, ms) =>
          setTimeout(() => {
            run();
            afterDue.push(kernel.isRunning());
          }, ms / scale),
        clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
    });
    kernels.push(kernel);
    try {
      await kernel.open('s1', `${site.base}/`);
      const page = contexts[0]?.pages().find((one) => one.url() === `${site.base}/`);
      if (page === undefined) {
        throw new Error('no page');
      }
      await page.mouse.wheel(0, 100);
      await vi.waitFor(() => expect(kernel.isRunning()).toBe(false), {
        timeout: 30_000,
        interval: 50,
      });
    } finally {
      spy.mockRestore();
    }
    // 第一次到点时浏览器还在（被推迟了），之后再无输入才回收。
    expect(afterDue[0]).toBe(true);
    expect(afterDue.at(-1)).toBe(false);
  });

  it.skipIf(frontmostSkipReason !== undefined)(
    '交给用户：启动后浏览器成为前台应用，开出的页面不归任何会话',
    async () => {
      const kernel = await fresh();
      const { tab } = await kernel.open('s1', `${site.base}/form`);
      expect(await frontmostPid()).not.toBe((await listProfileProcesses(profileDir))[0]);
      await kernel.show();
      await vi.waitFor(
        async () => expect(await listProfileProcesses(profileDir)).toContain(await frontmostPid()),
        { timeout: 10_000, interval: 100 },
      );
      expect((await kernel.list('s1')).map((one) => one.id)).toEqual([tab.id]);
      expect(await kernel.list('s2')).toEqual([]);
    },
  );

  it('启动检测：能驱动的程序给出版本', async () => {
    profileDir = await mkdtemp(path.join(tmpdir(), 'topos-browser-automation-test-'));
    const result = await probeBrowser(executable as string);
    expect(result.ok).toBe(true);
    expect(result).toHaveProperty('version', expect.stringMatching(/^\d+(\.\d+)+$/u));
  });
});

describe.skipIf(process.platform === 'win32')('启动检测（不需要本机有浏览器）', () => {
  it('一个立即退出的程序：定位认它可执行，真实启动判为不可用', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'topos-browser-automation-fake-'));
    const fake = path.join(dir, 'fake-browser');
    try {
      await writeFile(fake, '#!/bin/sh\nexit 0\n');
      await chmod(fake, 0o755);
      expect(isExecutableFile(fake)).toBe(true);
      expect(await probeBrowser(fake)).toEqual({ ok: false });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
