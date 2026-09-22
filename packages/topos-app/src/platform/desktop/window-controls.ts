/** 无系统标题栏时仍必须保留的三个窗口动作。 */
export type WindowControlAction = 'minimize' | 'toggle-maximize' | 'close';

type InvokeFn = (command: string, args?: unknown) => Promise<unknown>;

interface CurrentWindow {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  /** 当前是不是最大化。**这是唯一的判据**，界面不许自己记一份。 */
  isMaximized?: (() => Promise<boolean>) | undefined;
  /** 窗口尺寸变了。返回退订句柄。 */
  onResized?: ((handler: () => void) => Promise<() => void>) | undefined;
}

type DomListener = (type: string, listener: () => void) => void;

export interface WindowControlGlobals {
  readonly __TAURI__?:
    | {
        readonly core?: { readonly invoke?: InvokeFn } | undefined;
        readonly window?:
          { readonly getCurrentWindow?: (() => CurrentWindow) | undefined } | undefined;
      }
    | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
  /** 产线传的就是 `window` 本身，于是 WebView 自己的 resize 也能当触发器。 */
  readonly addEventListener?: DomListener | undefined;
  readonly removeEventListener?: DomListener | undefined;
}

const HANDLE_ACTIONS: Record<WindowControlAction, (current: CurrentWindow) => Promise<void>> = {
  minimize: (current) => current.minimize(),
  'toggle-maximize': (current) => current.toggleMaximize(),
  close: (current) => current.close(),
};

const INVOKE_COMMANDS: Record<WindowControlAction, string> = {
  minimize: 'plugin:window|minimize',
  'toggle-maximize': 'plugin:window|toggle_maximize',
  close: 'plugin:window|close',
};

/**
 * 操作当前窗口。
 *
 * 新壳走公开的全局 Window API；兼容入口沿用本包其它原生能力的 invoke 退路。
 * 返回动作有没有送达，避免 Promise 拒绝变成一次未处理异常。
 */
export async function runWindowControl(
  globals: WindowControlGlobals,
  action: WindowControlAction,
): Promise<boolean> {
  try {
    const current = globals.__TAURI__?.window?.getCurrentWindow?.();
    if (current !== undefined) {
      await HANDLE_ACTIONS[action](current);
      return true;
    }
    const invoke = globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
    if (invoke === undefined) {
      return false;
    }
    await invoke(INVOKE_COMMANDS[action], { label: 'main' });
    return true;
  } catch {
    return false;
  }
}

/**
 * 问系统：这个窗口现在是不是最大化。
 *
 * 问不出来就当作没最大化——中间那颗于是停在「最大化」上。这个兜底方向是有意的：
 * 把「还原」画在一个没最大化的窗口上，点下去什么都不会发生，而反过来只是少一次切换。
 */
export async function readWindowMaximized(globals: WindowControlGlobals): Promise<boolean> {
  try {
    const current = globals.__TAURI__?.window?.getCurrentWindow?.();
    const query = current?.isMaximized;
    if (query !== undefined && current !== undefined) {
      return await query.call(current);
    }
    const invoke = globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
    if (invoke === undefined) {
      return false;
    }
    return (await invoke('plugin:window|is_maximized', { label: 'main' })) === true;
  } catch {
    return false;
  }
}

/**
 * 跟住最大化状态，状态变了才回调；订阅上来先给一次当前值。
 *
 * **改变最大化状态的途径远不止那颗按钮**：双击标题栏、`Win` + `↑`、拖到屏幕顶边吸附、
 * 外接显示器插拔重排——所以这里不认「谁点了什么」，只认「窗口尺寸变了就重新去问一遍」。
 *
 * 两个触发器、**一个判据**：Tauri 的 `onResized` 是正路；WebView 自己的 `resize` 是
 * 后备（壳的 API 形状随版本变过，而这条 bug 在 Windows 上没法在本机验证）。两条都只是
 * 触发重新 `isMaximized()`，不各自算一份状态，因此多响一次只是多问一次。
 */
export function watchWindowMaximized(
  globals: WindowControlGlobals,
  onChange: (maximized: boolean) => void,
): () => void {
  let live = true;
  let last: boolean | undefined;
  let revision = 0;
  let unlisten: (() => void) | undefined;
  const refresh = (): void => {
    const currentRevision = ++revision;
    void readWindowMaximized(globals).then((maximized) => {
      if (!live || currentRevision !== revision || maximized === last) {
        return;
      }
      last = maximized;
      onChange(maximized);
    });
  };

  const current = globals.__TAURI__?.window?.getCurrentWindow?.();
  const subscribe = current?.onResized;
  if (subscribe !== undefined && current !== undefined) {
    void subscribe.call(current, refresh).then(
      (stop) => {
        // 订阅是异步的，句柄回来时这一轮可能已经撤了——那就立刻还回去，别留一条野监听。
        if (live) {
          unlisten = stop;
          return;
        }
        stop();
      },
      () => undefined,
    );
  }
  globals.addEventListener?.('resize', refresh);
  refresh();

  return () => {
    live = false;
    unlisten?.();
    globals.removeEventListener?.('resize', refresh);
  };
}
