/**
 * 窗口外框：**标题栏归谁画、滚动条归谁画**。
 *
 * 桌面壳把 macOS 的标题栏铺进了内容（`tauri.conf.json` 的 `titleBarStyle: "Overlay"`
 * + `hiddenTitle`），于是红绿灯直接浮在界面左上角。界面这边要做两件事：
 *
 *  1. **给红绿灯让出一块**，否则侧栏顶上那枚折栏按钮正好被三颗灯盖住；
 *  2. **画出可拖拽区**（`data-tauri-drag-region`），否则窗口没有任何地方能拖——
 *     标题栏一透明，系统那条拖拽带就没了。
 *
 * macOS 由 `Overlay` 把系统红绿灯铺进内容；Windows 则由平台配置关闭系统装饰，
 * 再由工作栏自绘窗控。Linux 的标题栏仍由系统绘制，浏览器里开发时更是连壳都没有。
 * 所以判断落在「平台 × 在不在壳里」上，不能只看其中一个。
 *
 * 滚动条正相反——WKWebView 默认那套本来就是 overlay 式（不占布局、静止时收起），
 * 自己再画一套只会把原生的顶掉；Chromium（Windows 上的 WebView2）默认那条灰色宽
 * 滚动条才是「很明显的 web 样式」。因此这里只输出一个开关，具体长相在
 * `native-chrome.css` 里。
 */

/** 认得出的桌面平台。认不出就是 `unknown`，**不冒充**任何一个。 */
export type WindowPlatform = 'macos' | 'windows' | 'linux' | 'unknown';

/**
 * 顶部为红绿灯让出的高度（px）。
 *
 * 三颗灯直径 12pt，在标准标题栏里纵向大致落在 y ∈ [8, 20]。留 28 是给它 8px 余量：
 * Tauri 自己的文档也提醒「标题栏高度随系统版本变」，贴着 20 留会在某个版本上压线。
 */
export const TRAFFIC_LIGHT_INSET_PX = 28;

export interface WindowChrome {
  readonly platform: WindowPlatform;
  /** 标题栏由界面接管（内容一直铺到窗口顶部，红绿灯浮在上面）。 */
  readonly overlayTitlebar: boolean;
  /** 工作栏需要呈现最小化、最大化与关闭按钮。 */
  readonly customWindowControls: boolean;
  /** 顶部安全区高度；不接管标题栏时是 0。 */
  readonly insetPx: number;
  /** 滚动条交还给系统画。 */
  readonly nativeScrollbar: boolean;
}

export interface WindowChromeEnv {
  readonly userAgent: string;
  readonly inTauri: boolean;
}

/** Tauri 往 WebView 里注的两个入口，任意一个在场就说明跑在壳里。 */
export interface TauriGlobals {
  readonly __TAURI__?: unknown;
  readonly __TAURI_INTERNALS__?: unknown;
}

export function detectPlatform(userAgent: string): WindowPlatform {
  if (/Macintosh|Mac OS X/i.test(userAgent)) {
    return 'macos';
  }
  if (/Windows/i.test(userAgent)) {
    return 'windows';
  }
  if (/X11|Linux/i.test(userAgent)) {
    return 'linux';
  }
  return 'unknown';
}

export function isTauriRuntime(globals: TauriGlobals): boolean {
  return globals.__TAURI__ !== undefined || globals.__TAURI_INTERNALS__ !== undefined;
}

export function resolveWindowChrome(env: WindowChromeEnv): WindowChrome {
  const platform = detectPlatform(env.userAgent);
  const macOverlay = env.inTauri && platform === 'macos';
  const customWindowControls = env.inTauri && platform === 'windows';
  return {
    platform,
    overlayTitlebar: macOverlay || customWindowControls,
    customWindowControls,
    insetPx: macOverlay ? TRAFFIC_LIGHT_INSET_PX : 0,
    nativeScrollbar: platform === 'macos',
  };
}

/**
 * 把结论写到根节点上：样式表**只认这三个开关和那个长度**。
 *
 * 走属性而不是给每个组件传 prop——顶部安全区要落在侧栏上、滚动条要落在所有滚动容器
 * 上，那是一件横切的事；一层层传下去只会在某个中间组件那里断掉。
 */
export function applyWindowChrome(root: HTMLElement, chrome: WindowChrome): void {
  root.dataset.platform = chrome.platform;
  root.dataset.titlebar = chrome.overlayTitlebar ? 'overlay' : 'system';
  root.dataset.scrollbar = chrome.nativeScrollbar ? 'native' : 'styled';
  root.style.setProperty('--titlebar-inset', `${chrome.insetPx}px`);
}

/** 从真实窗口读一遍环境并落到它的根节点上。产线接线走这一个入口。 */
export function applyWindowChromeFromEnv(win: Window): WindowChrome {
  const chrome = resolveWindowChrome({
    userAgent: win.navigator.userAgent,
    inTauri: isTauriRuntime(win as unknown as TauriGlobals),
  });
  applyWindowChrome(win.document.documentElement, chrome);
  return chrome;
}
