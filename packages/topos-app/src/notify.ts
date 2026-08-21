/**
 * 把一条通知**真的发出去**。策略（什么时候发）在 `notify-policy.ts`，这里只管投递。
 *
 * 顺序与 `pick-folder.ts` 那条阶梯同构，理由也一样——**缺任何一层都不得静默无声**，
 * 那就是「明明该提醒我却什么都没有」：
 *
 *  1. 测试 / 壳注入的 `__TOPOS_NOTIFY`；
 *  2. Tauri 的通知插件（`plugin:notification|notify`）——桌面壳里的正路；
 *  3. 浏览器 `Notification`（`pnpm dev` 起的预览里也看得到效果）。
 *
 * ## 为什么不用 `@tauri-apps/plugin-notification` 这个 npm 包
 *
 * 与 `pick-folder.ts` 同一条：本包**不依赖任何 Tauri 的 JS 包**。webview 里那个
 * `invoke` 全局本来就在，多一个 npm 依赖只是把同一件事包一层，而它会把 Tauri 的版本
 * 钉进这个纯前端包的依赖表——`@topos/app` 在浏览器里也要跑得起来（gallery 预览）。
 *
 * ## 权限
 *
 * Tauri 那一路要壳里授予 `notification:default`（`capabilities/default.json`），
 * 浏览器那一路要用户点过同意。**两者都不满足时只能无声**——这里如实返回 `false`，
 * 由调用方决定要不要记一笔，而不是假装发过了。
 */
export interface NotifyPayload {
  readonly title: string;
  readonly body: string;
}

type InvokeFn = (command: string, args?: unknown) => Promise<unknown>;

export interface NotifyGlobals {
  readonly __TOPOS_NOTIFY?: ((payload: NotifyPayload) => void) | undefined;
  readonly __TAURI__?: { readonly core?: { readonly invoke?: InvokeFn } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
  readonly Notification?: NotificationCtor | undefined;
}

interface NotificationCtor {
  new (title: string, options?: { body?: string }): unknown;
  readonly permission?: string;
  requestPermission?: () => Promise<string>;
}

/** 发一条。**返回它到底发出去没有**——静默失败是这条能力最要命的坏法。 */
export async function deliverNotification(
  globals: NotifyGlobals,
  payload: NotifyPayload,
): Promise<boolean> {
  if (globals.__TOPOS_NOTIFY !== undefined) {
    globals.__TOPOS_NOTIFY(payload);
    return true;
  }
  if (await viaTauri(globals, payload)) {
    return true;
  }
  return viaWebNotification(globals, payload);
}

async function viaTauri(globals: NotifyGlobals, payload: NotifyPayload): Promise<boolean> {
  const invoke = globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
  if (invoke === undefined) {
    return false;
  }
  try {
    /*
     * 插件命令的入参形状由 Tauri 的通知插件定：`{ options: { title, body } }`。
     * 权限没授予时它会抛——照 `pick-folder.ts` 的口径咽掉并退到下一层，
     * 而不是让一条通知把整轮状态推送带崩。
     */
    await invoke('plugin:notification|notify', { options: payload });
    return true;
  } catch {
    return false;
  }
}

async function viaWebNotification(
  globals: NotifyGlobals,
  payload: NotifyPayload,
): Promise<boolean> {
  const ctor = globals.Notification;
  if (ctor === undefined) {
    return false;
  }
  try {
    if (ctor.permission === 'denied') {
      return false;
    }
    if (ctor.permission !== 'granted') {
      const asked = await ctor.requestPermission?.();
      if (asked !== 'granted') {
        return false;
      }
    }
    new ctor(payload.title, { body: payload.body });
    return true;
  } catch {
    return false;
  }
}

declare global {
  interface Window {
    __TOPOS_NOTIFY?: (payload: NotifyPayload) => void;
  }
}
