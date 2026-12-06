/**
 * 内核单元测试用的假驱动：实现内核面向的窄接口，记录每次调用，并能模拟
 * 页面自己跳转、弹出新标签页、浏览器意外退出。
 */
import {
  cookieKeyOf,
  DriverTimeoutError,
  type BrowserCookie,
  type DriverBrowser,
  type DriverLocator,
  type DriverPage,
  type FieldFacts,
} from '@/kernel/driver.js';

export const PLAIN_FIELD: FieldFacts = {
  tag: 'input',
  type: 'text',
  autocomplete: '',
  name: '',
  id: '',
  placeholder: '',
  label: '',
};

export class FakePage implements DriverPage {
  currentUrl = 'about:blank';
  pageTitle = 'untitled';
  snapshotText = '- button "ok" [ref=e1]';
  text = '';
  closed = false;
  /** 按原始编号登记的字段事实；没登记的按普通文本框算。登记了的也是文档里的表单字段。 */
  readonly fields = new Map<string, FieldFacts>();
  /** 元素所属的表单（按原始编号记表单名）；没记的不在任何表单里。 */
  readonly forms = new Map<string, string>();
  /** 这些原始编号取提交事实时失败。 */
  readonly submitFactsFailing = new Set<string>();
  /** 设了之后页面级的字段探测失败。 */
  fieldProbeFailure: Error | undefined;
  /** 页面级字段探测与逐个取提交事实的次数。 */
  fieldProbes = 0;
  readonly submitFactsCalls: string[] = [];
  /** 这些原始编号的动作一律超时，模拟元素已不在页面上。 */
  readonly missing = new Set<string>();
  readonly hidden = new Set<string>();
  /** 按内嵌框架元素的原始编号登记它里面那份文档的地址；没登记的查不到。 */
  readonly frameUrls = new Map<string, string>();
  /** 各级框架累计的导航次数；测试直接改它来模拟子框架换了文档。 */
  frameNavigationCount = 0;
  readonly calls: string[] = [];
  /** 设了之后 goto 会停在这里，直到测试放行。 */
  gotoGate: Promise<void> | undefined;
  gotoFailure: Error | undefined;
  /** goto 结束后页面实际落在哪里（模拟重定向）。 */
  redirectTo: string | undefined;
  /** 取快照的过程中要发生的事（模拟取到一半页面跳走）。 */
  duringSnapshot: (() => void) | undefined;
  private readonly navigated: (() => void)[] = [];
  private readonly closedListeners: (() => void)[] = [];

  constructor(
    readonly id: string,
    readonly openerId: string | undefined = undefined,
  ) {}

  url() {
    return this.currentUrl;
  }
  async title() {
    return this.pageTitle;
  }
  async goto(url: string) {
    this.calls.push(`goto ${url}`);
    await this.gotoGate;
    if (this.gotoFailure !== undefined) {
      throw this.gotoFailure;
    }
    this.land(this.redirectTo ?? url);
  }
  async settle() {
    this.calls.push('settle');
  }
  async ariaSnapshot() {
    this.calls.push('snapshot');
    this.duringSnapshot?.();
    return this.snapshotText;
  }
  locator(rawRef: string): DriverLocator {
    const act = async (what: string) => {
      if (this.missing.has(rawRef)) {
        throw new DriverTimeoutError(`no element for ${rawRef}`);
      }
      this.calls.push(`${what} ${rawRef}`);
    };
    return {
      click: () => act('click'),
      fill: (text) => act(`fill[${text}]`),
      press: (key) => act(`press[${key}]`),
      select: (values) => act(`select[${values.join(',')}]`),
      hover: () => act('hover'),
      scrollIntoView: () => act('scrollIntoView'),
      setFiles: (files) => act(`setFiles[${files.join(',')}]`),
      isVisible: async () => !this.hidden.has(rawRef) && !this.missing.has(rawRef),
      facts: async () => this.fields.get(rawRef) ?? PLAIN_FIELD,
      submitFacts: async () => {
        this.submitFactsCalls.push(rawRef);
        if (this.missing.has(rawRef) || this.submitFactsFailing.has(rawRef)) {
          throw new DriverTimeoutError(`no submit facts for ${rawRef}`);
        }
        const form = this.forms.get(rawRef);
        return {
          form: form === undefined ? null : this.fieldsWhere((ref) => this.forms.get(ref) === form),
          loose: this.fieldsWhere((ref) => !this.forms.has(ref)),
        };
      },
      frameUrl: async () => this.frameUrls.get(rawRef),
    };
  }
  private fieldsWhere(keep: (rawRef: string) => boolean): FieldFacts[] {
    return [...this.fields.entries()].filter(([ref]) => keep(ref)).map(([, facts]) => facts);
  }
  async fieldFacts() {
    this.fieldProbes += 1;
    if (this.fieldProbeFailure !== undefined) {
      throw this.fieldProbeFailure;
    }
    return [...this.fields.values()];
  }
  frameNavigations() {
    return this.frameNavigationCount;
  }
  async visibleText() {
    this.calls.push('text');
    return this.text;
  }
  async scrollBy(deltaY: number) {
    this.calls.push(`scrollBy ${deltaY}`);
  }
  /** 截图返回的字节：缺省是一段 JPEG 文件头。 */
  screenshotBytes: Uint8Array = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3);
  /** 截图的过程中要发生的事（模拟截到一半页面跳走）。 */
  duringScreenshot: (() => void) | undefined;
  async screenshot() {
    this.calls.push('screenshot');
    this.duringScreenshot?.();
    return this.screenshotBytes;
  }
  /** 设了之后带到前台失败。 */
  bringFailure: Error | undefined;
  async bringToFront() {
    if (this.bringFailure !== undefined) {
      throw this.bringFailure;
    }
    this.calls.push('bringToFront');
  }
  async close() {
    this.calls.push('close');
    this.shut();
  }
  onMainFrameNavigated(listener: () => void) {
    this.navigated.push(listener);
  }
  onClosed(listener: () => void) {
    this.closedListeners.push(listener);
  }

  /** 页面落到新地址：等同于主框架导航。 */
  land(url: string) {
    this.currentUrl = url;
    for (const listener of this.navigated) {
      listener();
    }
  }
  /** 用户或页面自己关掉了这个标签页。 */
  shut() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const listener of this.closedListeners) {
      listener();
    }
  }
}

export class FakeBrowser implements DriverBrowser {
  readonly pages: FakePage[] = [];
  closeCalls = 0;
  showCalls = 0;
  /** 设了之后把窗口带到前台会失败。 */
  showFailure: Error | undefined;
  private serial = 0;
  private readonly pageListeners: ((page: DriverPage) => void)[] = [];
  private readonly closedListeners: (() => void)[] = [];
  private readonly userInputListeners: (() => void)[] = [];

  async openPage() {
    const page = new FakePage(`target-${++this.serial}`);
    this.pages.push(page);
    return page;
  }
  onPage(listener: (page: DriverPage) => void) {
    this.pageListeners.push(listener);
  }
  onClosed(listener: () => void) {
    this.closedListeners.push(listener);
  }
  onUserInput(listener: () => void) {
    this.userInputListeners.push(listener);
  }
  async product() {
    return 'Chrome/1.2.3.4';
  }
  async showWindow() {
    if (this.showFailure !== undefined) {
      throw this.showFailure;
    }
    this.showCalls += 1;
  }
  /** 这份资料里的 Cookie。 */
  readonly cookies: BrowserCookie[] = [];
  /** 浏览器不接受的 Cookie 名：整批里有它就整批拒绝。 */
  readonly rejectedCookieNames = new Set<string>();
  setCookieCalls = 0;
  async cookieKeys() {
    return new Set(this.cookies.map(cookieKeyOf));
  }
  async setCookies(cookies: readonly BrowserCookie[]) {
    this.setCookieCalls += 1;
    if (cookies.some((cookie) => this.rejectedCookieNames.has(cookie.name))) {
      throw new Error('Invalid cookie fields');
    }
    this.cookies.push(...cookies);
  }
  /** 设了之后关闭会停在这里，直到测试放行（模拟进程还没退完）。 */
  closeGate: Promise<void> | undefined;
  /** 设了之后关闭会失败（模拟进程关不掉）。 */
  closeFailure: Error | undefined;
  async close() {
    this.closeCalls += 1;
    await this.closeGate;
    if (this.closeFailure !== undefined) {
      throw this.closeFailure;
    }
  }

  /** 不是内核开的页面出现了（点链接开的新标签页，或用户自己开的）。 */
  emitPage(openerId: string | undefined): FakePage {
    const page = new FakePage(`target-${++this.serial}`, openerId);
    this.pages.push(page);
    for (const listener of this.pageListeners) {
      listener(page);
    }
    return page;
  }
  /** 某个页面上有人按了键、按了指针或滚了滚轮。 */
  emitUserInput() {
    for (const listener of this.userInputListeners) {
      listener();
    }
  }
  /** 浏览器不经内核自己退出了。 */
  die() {
    for (const listener of this.closedListeners) {
      listener();
    }
  }
}

/** 假启动器：记录启动次数，可让启动停在半途或失败。 */
export function fakeLauncher() {
  const state = {
    launches: 0,
    browsers: [] as FakeBrowser[],
    gate: undefined as Promise<void> | undefined,
    failure: undefined as Error | undefined,
    launch: async (): Promise<DriverBrowser> => {
      state.launches += 1;
      await state.gate;
      if (state.failure !== undefined) {
        throw state.failure;
      }
      const browser = new FakeBrowser();
      state.browsers.push(browser);
      return browser;
    },
    /** 最近一次启动出来的浏览器。 */
    get browser(): FakeBrowser {
      const last = state.browsers.at(-1);
      if (last === undefined) {
        throw new Error('browser not launched');
      }
      return last;
    },
  };
  return state;
}

/** 由测试推进的时钟：实现内核的定时接口，`advance` 按到期先后触发，不依赖真实时间。 */
export function manualTimers() {
  let now = 0;
  let serial = 0;
  const pending = new Map<number, { readonly at: number; readonly run: () => void }>();
  return {
    now(): number {
      return now;
    },
    set(run: () => void, ms: number): unknown {
      serial += 1;
      pending.set(serial, { at: now + ms, run });
      return serial;
    },
    clear(handle: unknown): void {
      pending.delete(handle as number);
    },
    /** 还没到期也没被取消的定时器个数。 */
    get armed(): number {
      return pending.size;
    },
    advance(ms: number): void {
      const until = now + ms;
      for (;;) {
        const due = [...pending.entries()]
          .filter(([, timer]) => timer.at <= until)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (due === undefined) {
          break;
        }
        pending.delete(due[0]);
        now = due[1].at;
        due[1].run();
      }
      now = until;
    },
  };
}

/** 可由测试手动放行的闸。 */
export function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
