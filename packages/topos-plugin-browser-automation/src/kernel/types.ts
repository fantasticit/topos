/**
 * 内核对外的类型。接口说明见本 change 的 `research/kernel-interface.md`。
 */
import type { BrowserCookie, LaunchBrowser } from './driver.js';

export type { BrowserCookie } from './driver.js';
import type { KernelTimers } from './idle-recycle.js';

/** 标签页的对外视图。`title` 属于页面内容，站点未放行时不给。 */
export interface TabView {
  readonly id: string;
  readonly url: string;
  /** `协议://主机[:端口]`；不是 http / https 页面时为 null。 */
  readonly origin: string | null;
  readonly title?: string;
}

/**
 * 站点闸门：内核自己不做授权判断，只在两个时刻问工具层。
 *
 * - `navigate`：内核即将把标签页导航到 `url`（`open` 时还没有标签页，`tabId` 为空）。
 *   答否则导航不发生，调用以 `BROWSER_ORIGIN_BLOCKED` 失败。
 * - `content`：内核即将返回或操作 `url` 所在页面的内容。答否则读类调用的结果标
 *   `blocked: true` 且不带任何页面内容，动作类调用以 `BROWSER_ORIGIN_BLOCKED` 失败。
 */
export interface OriginVisit {
  readonly sessionId: string;
  readonly tabId: string | undefined;
  readonly url: string;
  readonly origin: string | null;
  readonly phase: 'navigate' | 'content';
}

export type OriginGate = (visit: OriginVisit) => boolean | Promise<boolean>;

export interface BrowserKernelOptions {
  readonly launch: LaunchBrowser;
  /** 缺省全部放行。 */
  readonly gate?: OriginGate;
  /** 按编号的动作的时限。编号对应的元素不在时只能等到超时，所以要短。 */
  readonly actionTimeoutMs?: number;
  readonly navigationTimeoutMs?: number;
  /** 动作之后等页面就绪的上限。 */
  readonly settleTimeoutMs?: number;
  /** `wait` 的轮询间隔。 */
  readonly pollMs?: number;
  /** 空闲回收用的定时器；缺省是真实定时器。 */
  readonly timers?: KernelTimers;
  /**
   * 清空这份资料：`clearData` 在浏览器退出之后调它。缺省什么都不删（自带驱动的内核没有
   * 资料目录）；本机内核给的是 `profile-wipe.ts` 的 `wipeProfile`。
   */
  readonly wipeProfile?: () => Promise<void>;
}

/**
 * 一次提交要逐次问用户的原因：表单里有密码字段，或（没有密码时）有银行卡字段；判不出来的记
 * `unknown`，同样要问。验证码不在其列。
 */
export type SubmitSensitivity = 'password' | 'card' | 'unknown';

/** 快照里一个编号作为提交入口的结论，按手势分（点击、按回车）；不敏感的手势不出现。 */
export interface SubmitRisk {
  readonly click?: SubmitSensitivity;
  readonly enter?: SubmitSensitivity;
}

export interface SnapshotContent {
  readonly text: string;
  readonly truncated: boolean;
  /** 截断前的总字符数。 */
  readonly totalChars: number;
  /**
   * 敏感提交的预判：本份快照里点击或按回车会提交含密码或银行卡字段表单的编号（对外写法，
   * 含截断掉的），以及原因。没有这类编号时为空表。判据见 `sensitive.ts` 的 `submitRiskOf`。
   */
  readonly submits: Readonly<Record<string, SubmitRisk>>;
}

export interface TabResult {
  readonly tab: TabView;
  /** 当前站点未被闸门放行；为真时结果里没有任何页面内容。 */
  readonly blocked: boolean;
}

export interface SnapshotResult extends TabResult {
  readonly snapshot?: SnapshotContent;
}

export interface ReadContent {
  readonly text: string;
  readonly offset: number;
  /** 还有后续内容时给出下一段的偏移。 */
  readonly nextOffset?: number;
  readonly totalChars: number;
}

export interface ReadResult extends TabResult {
  readonly content?: ReadContent;
}

/** 实时画面的一帧：标签页地址与视口截图（JPEG）。 */
export interface TabFrame {
  readonly url: string;
  readonly image: Uint8Array;
}

/** 视口截图：JPEG 字节，内嵌框架已遮住。站点未放行时没有。 */
export interface ScreenshotResult extends TabResult {
  readonly image?: Uint8Array;
}

export type BrowserAction =
  | { readonly kind: 'click'; readonly ref: string }
  | { readonly kind: 'type'; readonly ref: string; readonly text: string }
  | { readonly kind: 'press'; readonly ref: string; readonly key: string }
  | { readonly kind: 'select'; readonly ref: string; readonly values: readonly string[] }
  | { readonly kind: 'hover'; readonly ref: string }
  /** 给编号则把该元素滚进视口；不给则整页纵向滚动 `deltaY` 像素（缺省 600）。 */
  | { readonly kind: 'scroll'; readonly ref?: string; readonly deltaY?: number }
  /**
   * 把一个本机文件设到文件输入框（`input[type=file]`）上；目标不是文件输入框报
   * `BROWSER_NOT_FILE_INPUT`。`file` 是绝对路径，内核不判它能不能给：调用方已限定在工作区内。
   */
  | { readonly kind: 'upload'; readonly ref: string; readonly file: string };

export interface SnapshotOptions {
  /** 缺省 4000。 */
  readonly maxChars?: number;
}

export interface ActOptions {
  /** 给了就在动作之后取一份新快照一并返回。 */
  readonly snapshot?: SnapshotOptions;
  /**
   * 这次动作已按敏感提交经用户当场放行（工具层据快照时的预判要求了单次放行）。不为真而动作
   * 执行前现判为敏感提交时，以 `BROWSER_SUBMIT_UNCONFIRMED` 拒绝、不执行。
   */
  readonly sensitiveSubmitConfirmed?: boolean;
}

export interface ReadOptions {
  /** 缺省 8000，上限 20000。 */
  readonly maxChars?: number;
  readonly offset?: number;
}

/** 等文字或元素出现（`visible`，缺省）或消失（`hidden`）。 */
export type WaitCondition =
  | { readonly text: string; readonly state?: 'visible' | 'hidden' }
  | { readonly ref: string; readonly state?: 'visible' | 'hidden' };

export interface WaitOptions {
  /** 缺省 10000，上限 30000。 */
  readonly timeoutMs?: number;
}

/**
 * 空闲回收：没有在途的调用、距最后一次调用结束（含 `show`）满 10 分钟，内核正常关闭浏览器并等
 * 进程退出。到点时页面上最近一次用户输入（键盘按下、指针按下、滚轮）不满 10 分钟，推迟到那次
 * 输入之后满 10 分钟再判；窗口里有用户自己开的页面时不关，顺延一个时限再查。回收不是终态：各会话原来的
 * 标签页此后按 `BROWSER_TAB_NOT_FOUND` 处理，下一次 `open` 或 `show` 重新启动浏览器。
 */
export interface BrowserKernel {
  isRunning(): boolean;
  /**
   * 把浏览器交给用户：没启动就启动，然后在前台开一个新标签页。不属于任何会话，不过站点闸门。
   * 启动失败报 `BROWSER_LAUNCH_FAILED`，窗口带不到前台报 `BROWSER_OPEN_FAILED`。
   */
  show(): Promise<void>;
  /**
   * 把该会话的一个标签页交给用户：激活它所在的窗口并选中它（接管卡上的「打开浏览器」）。不排在
   * 会话队列里，不过站点闸门，浏览器没在运行时不启动。标签页不属于该会话或已不在报
   * `BROWSER_TAB_NOT_FOUND`，带不到前台报 `BROWSER_OPEN_FAILED`。
   */
  reveal(sessionId: string, tabId: string): Promise<void>;
  /**
   * 把一段与浏览器无关的等待记为在途：期间不做空闲回收，结束后空闲时限重新起算。给接管等用户
   * 那一段用——用户正在这个浏览器里操作，内核却看不到任何调用。
   */
  hold<T>(work: () => Promise<T>): Promise<T>;
  /*
   * 以下按会话的调用都可以在末位带一个取消信号。信号中止时这次调用立刻以
   * `BROWSER_CANCELLED` 失败：还没轮到的不执行；已经在进行的不再做后续步骤，但已交给
   * 浏览器的那一步撤不回来，它落地或超时之前本会话的下一次调用排在后面。取消不影响
   * 内核与标签页之后的使用；`open` 途中被取消不留下标签页。
   */
  open(sessionId: string, url: string, signal?: AbortSignal): Promise<TabResult>;
  navigate(sessionId: string, tabId: string, url: string, signal?: AbortSignal): Promise<TabResult>;
  list(sessionId: string, signal?: AbortSignal): Promise<readonly TabView[]>;
  closeTab(sessionId: string, tabId: string, signal?: AbortSignal): Promise<void>;
  snapshot(
    sessionId: string,
    tabId: string,
    options?: SnapshotOptions,
    signal?: AbortSignal,
  ): Promise<SnapshotResult>;
  act(
    sessionId: string,
    tabId: string,
    action: BrowserAction,
    options?: ActOptions,
    signal?: AbortSignal,
  ): Promise<SnapshotResult>;
  read(
    sessionId: string,
    tabId: string,
    options?: ReadOptions,
    signal?: AbortSignal,
  ): Promise<ReadResult>;
  wait(
    sessionId: string,
    tabId: string,
    condition: WaitCondition,
    options?: WaitOptions,
    signal?: AbortSignal,
  ): Promise<TabResult>;
  /** 截当前视口；截图前后都过站点闸门，截到一半页面去了未放行的站点就不给图。 */
  screenshot(sessionId: string, tabId: string, signal?: AbortSignal): Promise<ScreenshotResult>;
  /**
   * 给用户看的实时画面（U30）：该会话那个标签页此刻的视口截图（内嵌框架同样遮住）与地址。不排在
   * 会话队列里、不过站点闸门（看的人是用户本人，不交给模型），不算一次使用（不推迟空闲回收），
   * 浏览器没在运行时不启动。标签页不属于该会话或已不在报 `BROWSER_TAB_NOT_FOUND`。
   */
  peek(sessionId: string, tabId: string): Promise<TabFrame>;
  /** 关掉这个会话的全部标签页。 */
  endSession(sessionId: string): Promise<void>;
  /**
   * 导入登录状态（U29）：没启动就静默启动，把这批 Cookie 并进资料，不覆盖已有的同一条（见
   * `cookie-merge.ts`），答写进去了的那些。不属于任何会话，不过站点闸门。
   */
  importCookies(cookies: readonly BrowserCookie[]): Promise<readonly BrowserCookie[]>;
  /**
   * 清除浏览数据：正常关闭浏览器并等进程退出，然后清空资料目录，使之回到全新状态。不是终态：
   * 各会话原来的标签页此后按 `BROWSER_TAB_NOT_FOUND` 处理，下一次 `open` 或 `show` 重新启动
   * 浏览器。清除期间到来的 `open` 与 `show` 排在清除之后才启动，不与清空资料并发；清除开始时
   * 正在进行的调用随浏览器关闭而失败。浏览器关不掉或资料清不掉时以原始错误拒绝（没有错误码，
   * 不是给用户看的）；内核已关闭时报 `BROWSER_CLOSED`。
   */
  clearData(): Promise<void>;
  /** 关闭浏览器并等进程退出。终态：之后需要页面的调用以 `BROWSER_CLOSED` 失败。 */
  close(): Promise<void>;
}
