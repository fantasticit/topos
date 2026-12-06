/**
 * 窄驱动接口的真实实现。**全包只有这一个文件引入驱动库**，这里只做薄适配，不放逻辑。
 *
 * 几条做法都来自本 change 的探针结论（`research/spike-playwright.md`）：
 * - 以本机浏览器起持久上下文，驱动库的默认参数全不要，参数表见 `launch-args.ts`；
 * - 开标签页走浏览器级协议的后台开页，不用驱动库的开页接口（那会把浏览器带到前台）；
 * - 新页面按浏览器给的目标标识认领，不按到达顺序（`target-claims.ts`）；
 * - 关闭只走正常关闭再等进程退出，不先发终止信号（那会丢掉刚写入的 Cookie）；
 * - 不接管宿主的进程信号：宿主怎么退出由宿主决定，管道一断浏览器自己退出。
 */
import { mkdir } from 'node:fs/promises';
import {
  chromium,
  errors,
  type BrowserContext,
  type CDPSession,
  type Locator,
  type Page,
} from 'playwright-core';
import {
  DriverTimeoutError,
  type DriverBrowser,
  type DriverLocator,
  type DriverPage,
  type FieldFacts,
  type SubmitFacts,
} from './driver.js';
import { cdpCookieKeys, cdpSetCookies, type CdpSend } from './cdp-cookies.js';
import { browserLaunchArgs } from './launch-args.js';
import { inspectInPage, type InspectMode } from './page-inspect.js';
import { waitForProfileExit } from './process-exit.js';
import { createTargetClaims } from './target-claims.js';

export interface LaunchInput {
  readonly executable: string;
  /** 浏览器资料目录；必须在插件自己的数据目录之下，由调用方给出。 */
  readonly profileDir: string;
  readonly headless?: boolean;
  readonly launchTimeoutMs?: number;
}

const LAUNCH_TIMEOUT_MS = 20_000;
const PAGE_ARRIVAL_MS = 10_000;
const TEXT_TIMEOUT_MS = 5_000;
/** 截图的 JPEG 质量：只截视口，这一档常见窗口下在几百 KB 以内，远低于随请求发送的上限。 */
const SCREENSHOT_QUALITY = 70;
/** 交给用户的那个标签页的起始页：浏览器自己的新标签页，地址栏已聚焦，用户直接输入网址。 */
const USER_START_URL = 'chrome://newtab/';

/** 页面向宿主报告「有用户输入」用的回调名。页面看得到它，调用它的后果只是推迟空闲回收。 */
const USER_INPUT_BINDING = '__userInputSeen';
const USER_INPUT_THROTTLE_MS = 1_000;

/**
 * 在每份文档里执行（初始化脚本）：可信的键盘按下、指针按下、滚轮发生时告诉宿主，只报
 * 「发生过」，不读也不传任何输入内容；同一份文档每秒至多报一次。不改动页面，不做任何隐藏
 * 自动化特征的处理。依据见 `research/spike-playwright.md` 第 10 节。
 */
function watchUserInput(input: { binding: string; throttleMs: number }) {
  let last = -Infinity;
  const report = (event: Event) => {
    if (!event.isTrusted || performance.now() - last < input.throttleMs) {
      return;
    }
    last = performance.now();
    const notify = (globalThis as Record<string, unknown>)[input.binding];
    if (typeof notify === 'function') {
      (notify as () => Promise<void>)().catch(() => undefined);
    }
  };
  for (const type of ['keydown', 'pointerdown', 'wheel']) {
    globalThis.addEventListener(type, report, { capture: true, passive: true });
  }
}

/** 把驱动库的超时统一成内核认识的那一种。 */
async function guarded<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof errors.TimeoutError) {
      throw new DriverTimeoutError(error.message);
    }
    throw error;
  }
}

/** 按模式在元素所在的页面里收集事实（见 `page-inspect.ts`）。 */
async function inspect(locator: Locator, mode: 'field', timeout: number): Promise<FieldFacts>;
async function inspect(locator: Locator, mode: 'submit', timeout: number): Promise<SubmitFacts>;
async function inspect(locator: Locator, mode: 'document', timeout: number): Promise<FieldFacts[]>;
async function inspect(locator: Locator, mode: InspectMode, timeout: number) {
  return guarded(locator.evaluate(inspectInPage, mode, { timeout }));
}

function wrapLocator(locator: Locator): DriverLocator {
  return {
    click: (timeout) => guarded(locator.click({ timeout })),
    fill: (text, timeout) => guarded(locator.fill(text, { timeout })),
    press: (key, timeout) => guarded(locator.press(key, { timeout })),
    select: async (values, timeout) => {
      await guarded(locator.selectOption([...values], { timeout }));
    },
    hover: (timeout) => guarded(locator.hover({ timeout })),
    scrollIntoView: (timeout) => guarded(locator.scrollIntoViewIfNeeded({ timeout })),
    setFiles: (files, timeout) => guarded(locator.setInputFiles([...files], { timeout })),
    isVisible: () => locator.isVisible(),
    facts: (timeout) => inspect(locator, 'field', timeout),
    submitFacts: (timeout) => inspect(locator, 'submit', timeout),
    frameUrl: async (timeout) => {
      const element = await guarded(locator.elementHandle({ timeout }));
      try {
        return (await element.contentFrame())?.url();
      } finally {
        await element.dispose().catch(() => undefined);
      }
    },
  };
}

function wrapPage(page: Page, id: string, openerId: string | undefined): DriverPage {
  let frameNavigations = 0;
  page.on('framenavigated', () => {
    frameNavigations += 1;
  });
  return {
    id,
    openerId,
    url: () => page.url(),
    title: () => page.title(),
    goto: async (url, timeout) => {
      await guarded(page.goto(url, { waitUntil: 'domcontentloaded', timeout }));
    },
    settle: async (timeout) => {
      await page.waitForLoadState('domcontentloaded', { timeout }).catch(() => undefined);
    },
    ariaSnapshot: () => page.ariaSnapshot({ mode: 'ai' }),
    locator: (rawRef) => wrapLocator(page.getByRef(rawRef)),
    visibleText: () => guarded(page.locator('body').innerText({ timeout: TEXT_TIMEOUT_MS })),
    fieldFacts: async (timeout) => {
      const perFrame = await Promise.all(
        page.frames().map((frame) => inspect(frame.locator(':root'), 'document', timeout)),
      );
      return perFrame.flat();
    },
    scrollBy: (deltaY) => page.evaluate((dy) => window.scrollBy(0, dy), deltaY),
    bringToFront: () => page.bringToFront(),
    close: () => page.close(),
    onMainFrameNavigated: (listener) => {
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) {
          listener();
        }
      });
    },
    frameNavigations: () => frameNavigations,
    onClosed: (listener) => {
      page.on('close', listener);
    },
    screenshot: async (timeout) =>
      new Uint8Array(
        await guarded(
          page.screenshot({
            type: 'jpeg',
            quality: SCREENSHOT_QUALITY,
            mask: [page.locator('iframe, frame')],
            timeout,
          }),
        ),
      ),
  };
}

/** 浏览器级会话的收发，按协议方法名的宽类型交给 `cdp-cookies.ts`。 */
function cdpSendOf(control: CDPSession): CdpSend {
  return (method, params) =>
    (control.send as (name: string, args?: Record<string, unknown>) => Promise<unknown>)(
      method,
      params,
    );
}

interface TargetInfo {
  readonly targetId: string;
  readonly openerId?: string;
}

async function targetInfoOf(context: BrowserContext, page: Page): Promise<TargetInfo> {
  const session = await context.newCDPSession(page);
  try {
    return (await session.send('Target.getTargetInfo')).targetInfo;
  } finally {
    await session.detach().catch(() => undefined);
  }
}

/** 在之后出现的每份文档里挂上用户输入的监听，返回登记通知对象的入口。 */
async function userInputOf(context: BrowserContext): Promise<(listener: () => void) => void> {
  const listeners: (() => void)[] = [];
  await context.exposeBinding(USER_INPUT_BINDING, () => {
    listeners.forEach((listener) => listener());
  });
  await context.addInitScript(watchUserInput, {
    binding: USER_INPUT_BINDING,
    throttleMs: USER_INPUT_THROTTLE_MS,
  });
  return (listener) => {
    listeners.push(listener);
  };
}

function driverOf(
  context: BrowserContext,
  control: CDPSession,
  profileDir: string,
  onUserInput: (listener: () => void) => void,
): DriverBrowser {
  const claims = createTargetClaims<DriverPage>(PAGE_ARRIVAL_MS);
  const pageListeners: ((page: DriverPage) => void)[] = [];
  const adopt = async (page: Page) => {
    let info: TargetInfo;
    try {
      info = await targetInfoOf(context, page);
    } catch {
      // 页面刚出现就没了，当它没来过。
      return;
    }
    const wrapped = wrapPage(page, info.targetId, info.openerId);
    if (!(await claims.arrived(info.targetId, wrapped))) {
      pageListeners.forEach((listener) => listener(wrapped));
    }
  };
  context.on('page', (page) => void adopt(page));
  return {
    openPage: () =>
      claims.open(async () => {
        const created = await control.send('Target.createTarget', {
          url: 'about:blank',
          background: true,
        });
        return created.targetId;
      }),
    showWindow: async () => {
      // 不带 `background`：浏览器把新标签页所在的窗口带到最前（静默启动后还没有窗口时会新开一个）。
      await control.send('Target.createTarget', { url: USER_START_URL });
    },
    onPage: (listener) => {
      pageListeners.push(listener);
    },
    onUserInput,
    onClosed: (listener) => {
      context.on('close', listener);
    },
    product: async () => (await control.send('Browser.getVersion')).product,
    cookieKeys: () => cdpCookieKeys(cdpSendOf(control)),
    setCookies: (cookies) => cdpSetCookies(cdpSendOf(control), cookies),
    close: async () => {
      await context.close().catch(() => undefined);
      await waitForProfileExit({ profileDir });
    },
  };
}

export async function launchBrowser(input: LaunchInput): Promise<DriverBrowser> {
  await mkdir(input.profileDir, { recursive: true, mode: 0o700 });
  const headless = input.headless === true;
  const context = await chromium.launchPersistentContext(input.profileDir, {
    executablePath: input.executable,
    headless,
    // 不做视口仿真，用真实窗口尺寸。
    viewport: null,
    ignoreDefaultArgs: true,
    args: browserLaunchArgs({ profileDir: input.profileDir, headless }),
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    timeout: input.launchTimeoutMs ?? LAUNCH_TIMEOUT_MS,
  });
  try {
    const browser = context.browser();
    if (browser === null) {
      throw new Error('browser handle unavailable');
    }
    const onUserInput = await userInputOf(context);
    return driverOf(context, await browser.newBrowserCDPSession(), input.profileDir, onUserInput);
  } catch (error) {
    await context.close().catch(() => undefined);
    await waitForProfileExit({ profileDir: input.profileDir });
    throw error;
  }
}
