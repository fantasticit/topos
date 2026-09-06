/** 无系统标题栏时仍必须保留的三个窗口动作。 */
export type WindowControlAction = 'minimize' | 'toggle-maximize' | 'close';

type InvokeFn = (command: string, args?: unknown) => Promise<unknown>;

interface CurrentWindow {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
}

export interface WindowControlGlobals {
  readonly __TAURI__?:
    | {
        readonly core?: { readonly invoke?: InvokeFn } | undefined;
        readonly window?:
          { readonly getCurrentWindow?: (() => CurrentWindow) | undefined } | undefined;
      }
    | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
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
