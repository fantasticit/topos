/**
 * 内核面向的窄驱动接口。
 *
 * 内核逻辑（登记、排队、编号、闸门、敏感字段）只依赖这几个接口；真实实现只有
 * `playwright-driver.ts` 一处，单元测试用假对象。接口里的时限一律是毫秒。
 */

/** 判定敏感字段要用到的元素事实；取不到的项给空串。 */
export interface FieldFacts {
  readonly tag: string;
  readonly type: string;
  readonly autocomplete: string;
  readonly name: string;
  readonly id: string;
  readonly placeholder: string;
  /** 关联标签文字与 aria-label 拼在一起。 */
  readonly label: string;
}

/**
 * 判定「这个元素会不会提交敏感表单」要用到的事实，都取自元素所在的那份文档。
 * 归属按浏览器自己的表单关联（含 `form` 属性）；表单里开放影子树中的字段也算这张表单的。
 */
export interface SubmitFacts {
  /** 元素所属表单里的字段；不在任何表单里为 null。 */
  readonly form: readonly FieldFacts[] | null;
  /** 同一份文档里不属于任何表单的字段。 */
  readonly loose: readonly FieldFacts[];
}

/**
 * 一条要写入的 Cookie（导入登录状态用）。`domain` 以点开头的是域 Cookie，否则只属于这一个
 * 主机；`expires` 是 Unix 秒，会话 Cookie 为 -1。
 */
export interface BrowserCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly expires: number;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: 'Strict' | 'Lax' | 'None';
}

/** 同名、同域、同路径即同一条 Cookie。 */
export function cookieKeyOf(cookie: {
  readonly name: string;
  readonly domain: string;
  readonly path: string;
}): string {
  return JSON.stringify([cookie.name, cookie.domain, cookie.path]);
}

export interface DriverLocator {
  click(timeoutMs: number): Promise<void>;
  /** 整体替换输入框内容。 */
  fill(text: string, timeoutMs: number): Promise<void>;
  press(key: string, timeoutMs: number): Promise<void>;
  select(values: readonly string[], timeoutMs: number): Promise<void>;
  hover(timeoutMs: number): Promise<void>;
  scrollIntoView(timeoutMs: number): Promise<void>;
  /** 把这些本机文件设到文件输入框上，替换原有的选择。 */
  setFiles(files: readonly string[], timeoutMs: number): Promise<void>;
  isVisible(): Promise<boolean>;
  facts(timeoutMs: number): Promise<FieldFacts>;
  submitFacts(timeoutMs: number): Promise<SubmitFacts>;
  /** 这个元素是内嵌框架时，它里面那份文档的地址；不是框架或查不到则没有。 */
  frameUrl(timeoutMs: number): Promise<string | undefined>;
}

export interface DriverPage {
  /** 浏览器给这个页面的稳定标识。 */
  readonly id: string;
  /** 打开它的页面的标识；不是由别的页面打开的则没有。 */
  readonly openerId: string | undefined;
  url(): string;
  title(): Promise<string>;
  goto(url: string, timeoutMs: number): Promise<void>;
  /** 等页面文档就绪；到时限仍未就绪不算错。 */
  settle(timeoutMs: number): Promise<void>;
  /** 带原始元素编号的可访问性树文本。 */
  ariaSnapshot(): Promise<string>;
  /** 按最近一次快照里的原始编号定位。 */
  locator(rawRef: string): DriverLocator;
  visibleText(): Promise<string>;
  /** 各级框架里全部表单字段（含开放影子树里的）的事实；只用来判「页面上有没有敏感字段」。 */
  fieldFacts(timeoutMs: number): Promise<readonly FieldFacts[]>;
  scrollBy(deltaY: number): Promise<void>;
  /**
   * 把这个标签页交给用户：激活它所在的窗口并选中它。会抢焦点，只在用户主动要时调用（探针结论
   * 见 `research/spike-playwright.md` 第 9 节）。
   */
  bringToFront(): Promise<void>;
  close(): Promise<void>;
  onMainFrameNavigated(listener: () => void): void;
  /** 各级框架（含主框架）累计的导航次数，用来发现「取快照途中有框架换了文档」。 */
  frameNavigations(): number;
  onClosed(listener: () => void): void;
  /**
   * 当前视口的 JPEG 截图。内嵌框架一律遮住：闸门放行的只是顶层页面的站点，框架里可能是别的
   * 站点的内容（与快照拿掉外站框架同一条规矩，见 `frame-filter.ts`）。
   */
  screenshot(timeoutMs: number): Promise<Uint8Array>;
}

export interface DriverBrowser {
  /** 在后台开一个空白标签页，不把浏览器带到前台。 */
  openPage(): Promise<DriverPage>;
  /**
   * 在前台开一个新标签页，把浏览器窗口带到最前，交给用户自己用。这是用户主动要的，会抢焦点。
   * 这个页面随后经 `onPage` 通知出来，没有来源页，所以不归任何会话。
   */
  showWindow(): Promise<void>;
  /** 不是经 `openPage` 开出来的页面出现时通知。 */
  onPage(listener: (page: DriverPage) => void): void;
  /**
   * 任何页面（含内嵌框架）上出现可信的键盘按下、指针按下或滚轮时通知，不带输入内容；
   * 同一份文档每秒至多通知一次。指针移动不算：没有人操作时浏览器也会自己补发。
   */
  onUserInput(listener: () => void): void;
  /** 浏览器断开（含自己退出）时通知。 */
  onClosed(listener: () => void): void;
  /** 形如 `Chrome/131.0.6778.86` 的产品串。 */
  product(): Promise<string>;
  /** 这份资料里已有的 Cookie 的键（见 `cookieKeyOf`）。 */
  cookieKeys(): Promise<ReadonlySet<string>>;
  /** 写入一批 Cookie；其中任何一条不被接受时整批拒绝。 */
  setCookies(cookies: readonly BrowserCookie[]): Promise<void>;
  /** 正常关闭并等进程真正退出。 */
  close(): Promise<void>;
}

export type LaunchBrowser = () => Promise<DriverBrowser>;

/** 驱动层把「时限内没完成」统一成这个错误，内核据此区分超时与其他失败。 */
export class DriverTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriverTimeoutError';
  }
}
