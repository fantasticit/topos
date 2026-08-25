/**
 * **把一个链接交给系统去打开。**
 *
 * ## 为什么需要这一层
 *
 * 转录里的链接渲染成 `<a href target="_blank">`（`MentionText.tsx` 的
 * `MarkdownLink`）。那在浏览器里是对的，在**桌面壳里什么都不会发生**——webview
 * 拦下新窗口请求，而壳此前没有任何一条路把它转给系统浏览器。用户点了一下，
 * 屏幕上毫无反应，也没有任何一处报错。
 *
 * ## 协议白名单**不在这里**
 *
 * 这一层只负责把点击转过去；「什么协议才允许被打开」由壳的 `open_external` 命令
 * 说了算（`lib.rs` 的 `OPENABLE_SCHEMES`）。判据必须在页面够不着的地方：这一页上
 * 跑着的不只有我们自己的界面，内核级插件贡献的 `ui/index.js` 与本应用同 realm、
 * 同权限——把校验放在这里，等于让被防的一方自己看门。
 *
 * ## 浏览器里照旧走原生行为
 *
 * 拿不到 `invoke`（开发时用浏览器开页面、或将来的 web 版）就返回 `false`，
 * 调用方据此**不阻止**默认行为，`target="_blank"` 原样生效。
 */
type InvokeFn = (command: string, args?: unknown) => Promise<unknown>;

export interface OpenLinkGlobals {
  readonly __TAURI__?: { readonly core?: { readonly invoke?: InvokeFn } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
}

/** 壳里那条命令的名字。**只此一处**：两边各拼一遍，改名那天会悄悄不认。 */
export const OPEN_EXTERNAL_COMMAND = 'open_external';

/**
 * 这一下**能不能交给壳**。
 *
 * **必须是同步的**：调用方要在事件处理器里当场决定阻不阻止默认行为，而
 * `preventDefault` 过不了 `await`（等回来那一帧浏览器早就按原生行为处理完了）。
 * 拿它的返回值判断，浏览器里那条 `target="_blank"` 才留得住。
 */
export function desktopOpenerOf(globals: OpenLinkGlobals): InvokeFn | undefined {
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}

/**
 * 在桌面壳里打开一个链接。
 *
 * 回 `true` 表示壳收下了这一下；回 `false` 表示这里不是桌面壳（调用方本就不该
 * 阻止默认行为，判据见 {@link desktopOpenerOf}）。
 *
 * **壳拒绝时也回 `true`**：那一下确实被接管了，只是被拒了——协议不在白名单里。
 */
export async function openExternalLink(globals: OpenLinkGlobals, url: string): Promise<boolean> {
  const invoke = desktopOpenerOf(globals);
  if (invoke === undefined) {
    return false;
  }
  try {
    await invoke(OPEN_EXTERNAL_COMMAND, { url });
  } catch {
    /*
     * **咽掉，但仍然算接管**。壳那句拒绝的话今天没有落点——转录里的链接不属于任何
     * 一次运行，`lastError` 那一格是提交失败用的。留一条控制台噪音比把一次点击
     * 变成一次报错弹窗好；而"点了没反应"这件事，与协议不在白名单里是同一个结论。
     */
    return true;
  }
  return true;
}
